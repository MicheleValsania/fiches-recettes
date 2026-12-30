import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./App.css";
import "./print.css";

import type { FicheTechnique, IngredientLine } from "./types/fiche";
import { foodSafetyIssues, normalizeFoodSafety, safetyFingerprint } from "./utils/foodSafety";
import type { PathScreen } from "./utils/guidedPaths";
import FicheForm from "./components/FicheForm";
import Notice, { type NoticeState } from "./components/Notice";
import FichePreview from "./components/FichePreview";
import AuthPortal from "./components/AuthPortal";
import CategorySetupModal from "./components/CategorySetupModal";
import MergeDialog from "./components/MergeDialog";
import PasswordDialog from "./components/PasswordDialog";
import SettingsPage from "./components/SettingsPage";
import LegalLinks, { GUIDE_OPENED_EVENT } from "./components/LegalLinks";
import OnboardingHub, {
  type OnboardingState,
  type OnboardingStepId,
} from "./components/OnboardingHub";
import { getInitialLang, LANG_STORAGE_KEY, localeByLang, t, type Lang } from "./i18n";
import { ProductsPage, type ProductIndexItem } from "./components/ProductsPage";
import ProposalsPage from "./components/ProposalsPage";
import { SuppliersPage } from "./components/SuppliersPage";
import { LibraryPage } from "./components/LibraryPage";
import type { LibrarySort } from "./utils/library";
import { SupplierDetailPage } from "./components/SupplierDetailPage";
import { EMPTY_NEW_PRODUCT, productEditFrom, type NewProductDraft, type ProductEdit } from "./utils/productEdits";
import { downloadBlob, downloadJson, readJsonFile, safeFilename } from "./utils/exporters";
import { importSupplierCsvItems, readFileText } from "./utils/supplierCsvImport";
import { useFicheCosting } from "./hooks/useFicheCosting";
import { loadPriceIndex, loadSubRecipeCosts } from "./utils/ficheCosting";
import { buildExportEnvelopeV11 } from "./utils/exportV11";
import { exportSupplierOrderListPdf } from "./utils/pdf";
import { renderElementToA4PdfBlob } from "./utils/sheetPdf";
import { createZipBlob } from "./utils/zip";
import {
  API_AUTH_EXPIRED_EVENT,
  checkApiSession,
  inviteTokenFromLocation,
  resetTokenFromLocation,
  setApiToken,
  loadOnboardingProgress,
  saveOnboardingProgress,
  type ApiSession,
  type ApiAuthOptions,
} from "./utils/apiBase";
import { normalizeName } from "./utils/nameMatch";
import { clearSessionData, onboardingKey, purgeLegacyDraft, readDraft, writeDraft } from "./utils/localDraft";
import {
  deleteFicheFromDb,
  listFichesFromDb,
  setFicheArchived,
  loadFicheFromDb,
  saveFicheToDb,
  validateFiche,
  listProposals,
  ApiError,
  type FicheListItem,
  getSettings,
  type Settings,
} from "./utils/db";
import { parseSupplierCsv, type SupplierCsvItem } from "./utils/csvImport";
import { linkIngredientsToCatalog, priceFromIndex, priceWithSubRecipes } from "./utils/catalog";
import {
  listSuppliers,
  mergeSupplier,
  mergeSupplierProduct,
  listSupplierProducts,
  type Supplier,
  type SupplierProduct,
  upsertSupplier,
  upsertSupplierProduct,
  updateSupplierProduct,
  renameSupplier,
  renameSupplierProduct,
  deleteSupplier,
  deleteSupplierProduct,
} from "./utils/suppliers";

const UI_SCALE_STORAGE_KEY = "fiches-recettes:compact-view";

type EditorNavContext = {
  source: "library";
  ids: string[];
  index: number;
  sort: LibrarySort;
};

function newFiche(): FicheTechnique {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: "",
    category: "",
    portions: 4,
    allergens: [],
    equipment: [],
    ingredients: [{ name: "", qty: "", note: "" }],
    steps: [""],
    notes: "",
    createdAt: now,
    updatedAt: now,
  };
}

function importedFicheAsCopy(value: unknown): FicheTechnique {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid fiche JSON");
  }

  const imported = value as Partial<FicheTechnique>;
  if (
    typeof imported.title !== "string" ||
    !Array.isArray(imported.ingredients) ||
    !Array.isArray(imported.steps)
  ) {
    throw new Error("Invalid fiche JSON");
  }

  const ingredients = imported.ingredients.map((ingredient) => {
    if (
      !ingredient ||
      typeof ingredient !== "object" ||
      typeof ingredient.name !== "string" ||
      typeof ingredient.qty !== "string"
    ) {
      throw new Error("Invalid ingredient JSON");
    }

    const copy: IngredientLine = { ...ingredient };
    delete copy.supplierId;
    delete copy.supplierProductId;
    return copy;
  });
  const fresh = newFiche();
  const now = new Date().toISOString();

  return {
    ...fresh,
    ...imported,
    id: fresh.id,
    ingredients,
    foodSafety: normalizeFoodSafety(imported.foodSafety),
    // Une copie importée n'est jamais « validée » : quelqu'un doit la relire ici.
    validation: undefined,
    revision: undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export default function App() {
  const [lang, setLang] = useState<Lang>(() => getInitialLang());
  const [compactMode, setCompactMode] = useState<boolean>(() => {
    const raw = localStorage.getItem(UI_SCALE_STORAGE_KEY);
    if (raw === null) return true;
    return raw === "1";
  });
  const [authState, setAuthState] = useState<"checking" | "authenticated" | "unauthenticated">("checking");
  const [authError, setAuthError] = useState("");
  const [apiSession, setApiSession] = useState<ApiSession | null>(null);
  const [apiAuthOptions, setApiAuthOptions] = useState<ApiAuthOptions>({
    registrationEnabled: false,
    legacyLoginEnabled: true,
    passwordResetEnabled: false,
  });
  const [onboarding, setOnboarding] = useState<OnboardingState>({ completedSteps: [], tourSeen: false });
  const [onboardingLoaded, setOnboardingLoaded] = useState(false);
  const [pendingInvite] = useState(() => Boolean(inviteTokenFromLocation() || resetTokenFromLocation()));
  const [fiche, setFiche] = useState<FicheTechnique>(() => newFiche());
  const { subRecipeCosts, getPriceForIngredient, rebuildPriceIndex } = useFicheCosting(fiche);
  const lastDbSnapshotRef = useRef<string>(JSON.stringify(fiche));
  // Session dont le brouillon a été relu : on n'écrit rien avant, pour ne jamais
  // ranger la fiche d'un compte sous la clé d'un autre.
  const [draftSession, setDraftSession] = useState<ApiSession | null>(null);

  useEffect(() => {
    purgeLegacyDraft(localStorage);
  }, []);

  useEffect(() => {
    if (!apiSession) {
      setDraftSession(null);
      return;
    }
    const saved = readDraft<Partial<FicheTechnique>>(localStorage, apiSession);
    if (saved && typeof saved === "object") {
      const restored = { ...newFiche(), ...saved };
      setFiche(restored);
      lastDbSnapshotRef.current = JSON.stringify(restored);
    }
    setDraftSession(apiSession);
  }, [apiSession]);

  useEffect(() => {
    if (draftSession) writeDraft(localStorage, draftSession, fiche);
  }, [fiche, draftSession]);

  useEffect(() => {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  }, [lang]);

  useEffect(() => {
    localStorage.setItem(UI_SCALE_STORAGE_KEY, compactMode ? "1" : "0");
  }, [compactMode]);

  useEffect(() => {
    let active = true;
    void checkApiSession().then((result) => {
      if (!active) return;
      setApiAuthOptions(result.options);
      if (result.status === "ok") {
        setApiSession(result.session);
        setAuthState("authenticated");
        setAuthError("");
      } else {
        setApiSession(null);
        setAuthState("unauthenticated");
        if (result.status === "offline") setAuthError(t(lang, "auth.offline"));
      }
    });

    const handleExpiredSession = () => {
      setApiSession(null);
      setAuthState("unauthenticated");
      setAuthError(t(lang, "auth.sessionExpired"));
    };
    window.addEventListener(API_AUTH_EXPIRED_EVENT, handleExpiredSession);
    return () => {
      active = false;
      window.removeEventListener(API_AUTH_EXPIRED_EVENT, handleExpiredSession);
    };
  }, [lang]);

  useEffect(() => {
    if (authState !== "authenticated" || !apiSession) return;
    let active = true;
    const storageKey = onboardingKey(apiSession);
    void loadOnboardingProgress()
      .then((progress) => {
        if (!active) return;
        if (progress.persisted) {
          setOnboarding({
            completedSteps: progress.completedSteps as OnboardingStepId[],
            tourSeen: progress.tourSeen,
          });
        } else {
          const local = localStorage.getItem(storageKey);
          setOnboarding(local ? JSON.parse(local) : { completedSteps: [], tourSeen: true });
        }
      })
      .catch(() => {
        if (active) setOnboarding({ completedSteps: [], tourSeen: true });
      })
      .finally(() => {
        if (active) setOnboardingLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [apiSession, authState]);

  const previewRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const librarySearchRef = useRef<HTMLInputElement>(null);
  const supplierSearchRef = useRef<HTMLInputElement>(null);
  const productsSearchRef = useRef<HTMLInputElement>(null);
  const supplierProductsSearchRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const noticeId = useRef(0);
  /** Message après une action ; vide : efface le précédent. Le même message deux fois se voit deux fois. */
  const setDbStatus = useCallback((text: string, tone: NoticeState["tone"] = "ok") => {
    noticeId.current += 1;
    setNotice(text ? { id: noticeId.current, text, tone } : null);
  }, []);
  const closeNotice = useCallback(() => setNotice(null), []);
  const [dbBusy, setDbBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importStatus, setImportStatus] = useState("");
  const [view, setView] = useState<"editor" | "library" | "suppliers" | "supplierDetail" | "products" | "settings" | "proposals">(
    "editor"
  );
  const [proposalCount, setProposalCount] = useState(0);
  // Paramètres de l'établissement ; tant que les catégories ne sont pas choisies, la fenêtre
  // « Organiser vos fiches » passe avant la visite guidée.
  const [tenantSettings, setTenantSettings] = useState<Settings | null>(null);
  const [categoriesVersion, setCategoriesVersion] = useState(0);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [library, setLibrary] = useState<FicheListItem[]>([]);
  // Bibliothèque : fiches actives, ou archives.
  const [libraryArchived, setLibraryArchived] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCategoryQuery, setLibraryCategoryQuery] = useState("");
  const [librarySort, setLibrarySort] = useState<LibrarySort>("updated");
  const [editorNavContext, setEditorNavContext] = useState<EditorNavContext | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierQuery, setSupplierQuery] = useState("");
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null);
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([]);
  const [supplierProductEdits, setSupplierProductEdits] = useState<Record<string, ProductEdit>>({});
  const [newSupplierName, setNewSupplierName] = useState("");
  const [supplierNameEdit, setSupplierNameEdit] = useState("");
  const [newProduct, setNewProduct] = useState<NewProductDraft>(EMPTY_NEW_PRODUCT);
  const [supplierProductQuery, setSupplierProductQuery] = useState("");
  const [allProducts, setAllProducts] = useState<ProductIndexItem[]>([]);
  const [openPriceHistory, setOpenPriceHistory] = useState<Record<string, boolean>>({});

  // Référence à jour : deux étapes cochées coup sur coup ne s'écrasent pas.
  const onboardingRef = useRef(onboarding);
  onboardingRef.current = onboarding;

  const updateOnboarding = (next: OnboardingState) => {
    onboardingRef.current = next;
    setOnboarding(next);
    if (!apiSession) return;
    if (apiSession.user) {
      void saveOnboardingProgress(next).catch(() => undefined);
      return;
    }
    localStorage.setItem(onboardingKey(apiSession), JSON.stringify(next));
  };

  const onLogout = () => {
    const hasContent =
      fiche.title.trim() || fiche.ingredients.some((ingredient) => ingredient.name.trim() || ingredient.qty.trim());
    if (
      hasContent &&
      JSON.stringify(fiche) !== lastDbSnapshotRef.current &&
      !window.confirm(t(lang, "app.logoutUnsaved"))
    ) {
      return;
    }
    if (apiSession) clearSessionData(localStorage, apiSession);
    setApiToken("");
    window.location.reload();
  };

  const completeOnboardingStep = (step: OnboardingStepId) => {
    const current = onboardingRef.current;
    if (!onboardingLoaded || current.completedSteps.includes(step)) return;
    updateOnboarding({ ...current, completedSteps: [...current.completedSteps, step] });
  };

  const onFicheChange = (next: FicheTechnique) => {
    // Un produit choisi par l'utilisateur pour un ingrédient : étape « Relier les ingrédients ».
    const linked = (f: FicheTechnique) => f.ingredients.filter((i) => i.supplierProductId || i.subFicheId).length;
    if (linked(next) > linked(fiche)) completeOnboardingStep("link");
    setFiche(next);
  };

  // Propositions en attente : au démarrage, puis chaque fois que l'on revient sur l'onglet (l'IA est ailleurs).
  useEffect(() => {
    if (!apiSession) {
      setProposalCount(0);
      return;
    }
    let active = true;
    // Lien d'approbation donné par l'IA (?propositions=1) : on ouvre la liste, puis l'adresse redevient propre.
    if (new URLSearchParams(window.location.search).has("propositions")) {
      setView("proposals");
      window.history.replaceState(null, "", window.location.pathname);
    }
    const refresh = () => {
      listProposals()
        .then((list) => {
          if (active) setProposalCount(list.length);
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [apiSession]);

  // Visites guidées : ouvre l'écran de l'étape. Les Paramètres passent par l'enregistrement automatique.
  const showScreenForTour = (screen: PathScreen) => {
    if (screen === "settings") void onOpenSettings();
    else setView("editor");
  };

  useEffect(() => {
    if (!apiSession) {
      setTenantSettings(null);
      return;
    }
    // Sans ces réglages, ni « Paramètres » ni validation : après un échec (réseau du téléphone), on réessaie,
    // de plus en plus rarement, et dès que l'on revient sur l'onglet.
    let active = true;
    let loaded = false;
    let timer = 0;
    let delay = 2000;
    const load = () => {
      window.clearTimeout(timer);
      if (loaded) return;
      getSettings()
        .then((settings) => {
          loaded = true;
          if (active) setTenantSettings(settings);
        })
        .catch(() => {
          if (!active) return;
          window.clearTimeout(timer);
          timer = window.setTimeout(load, delay);
          delay = Math.min(delay * 2, 60_000);
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("focus", load);
    };
  }, [apiSession?.tenant.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const needsCategorySetup = Boolean(tenantSettings && !tenantSettings.categoriesSetupDone && tenantSettings.canManage);

  // Créé depuis la fiche : on le dit (jamais de création silencieuse) et Premiers pas suit.
  const onCatalogCreated = (event: { kind: "supplier" | "product" | "price"; name: string }) => {
    if (event.kind === "supplier") {
      setDbStatus(t(lang, "status.ficheSupplierCreated", { name: event.name }));
      completeOnboardingStep("supplier");
    } else if (event.kind === "product") {
      setDbStatus(t(lang, "status.ficheProductCreated", { name: event.name }));
    } else {
      completeOnboardingStep("products");
    }
  };

  // La fiche d'exemple est déjà complète : l'étape compte sur une fiche de l'utilisateur.
  const isExampleFiche = /\(exemple\)\s*$/i.test(fiche.title);
  const onFoodCostComplete = useCallback(() => {
    if (!isExampleFiche) completeOnboardingStep("foodcost");
    // completeOnboardingStep lit l'état à jour par référence.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isExampleFiche, onboardingLoaded]);

  // Étape « hygiène » : plus rien ne manque sur une fiche de l'utilisateur (valider reste réservé aux responsables).
  const hygieneComplete = !isExampleFiche && foodSafetyIssues(fiche).length === 0;
  const onHygieneComplete = useEffectEvent(() => completeOnboardingStep("hygiene"));
  useEffect(() => {
    if (hygieneComplete && onboardingLoaded) onHygieneComplete();
  }, [hygieneComplete, onboardingLoaded]);

  const onGuideOpened = useEffectEvent(() => completeOnboardingStep("guide"));
  useEffect(() => {
    const listener = () => onGuideOpened();
    window.addEventListener(GUIDE_OPENED_EVENT, listener);
    return () => window.removeEventListener(GUIDE_OPENED_EVENT, listener);
  }, []);

  const onGlobalKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toLowerCase();
    const isEditable =
      tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable;

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (!dbBusy) onSaveDb();
      return;
    }

    if (view === "editor" && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      if (isEditable) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        void onNavigateEditor(-1);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        void onNavigateEditor(1);
        return;
      }
    }

    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (isEditable) return;
      event.preventDefault();
      if (view === "library") librarySearchRef.current?.focus();
      else if (view === "suppliers") supplierSearchRef.current?.focus();
      else if (view === "products") productsSearchRef.current?.focus();
      else if (view === "supplierDetail") supplierProductsSearchRef.current?.focus();
    }
  });

  useEffect(() => {
    const handler = (event: KeyboardEvent) => onGlobalKeyDown(event);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const fileNameBase = useMemo(() => {
    const title = fiche.title?.trim() ? fiche.title.trim() : "fiche-technique";
    return safeFilename(title);
  }, [fiche.title]);

  async function onImportJson(file: File) {
    try {
      const imported = await readJsonFile<unknown>(file);
      const copy = importedFicheAsCopy(imported);
      // Les liens d'un autre compte ont été retirés : on relie au catalogue de ce compte par les noms.
      try {
        copy.ingredients = await linkIngredientsToCatalog(copy.ingredients, await listSuppliers(), listSupplierProducts);
      } catch {
        // Catalogue injoignable : la fiche est importée sans liens, comme avant.
      }
      setEditorNavContext(null);
      setFiche(copy);
      setDbStatus(t(lang, "status.ficheImportedAsCopy"));
    } catch {
      alert(t(lang, "app.invalidJson"));
    }
  }

  async function onExportPdfOneClick() {
    if (!previewRef.current) return;
    try {
      setDbBusy(true);
      setDbStatus(t(lang, "status.pdfCreating"));
      downloadBlob(await renderElementToA4PdfBlob(previewRef.current), `${fileNameBase}.pdf`);
      setDbStatus(t(lang, "status.fileDownloaded", { name: `${fileNameBase}.pdf` }));
      completeOnboardingStep("export");
    } catch {
      setDbStatus(t(lang, "status.pdfError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onExportSupplierOrderPdf() {
    if (!selectedSupplier) return;
    if (supplierProducts.length === 0) {
      setDbStatus(t(lang, "status.noSupplierProductsToExport"), "error");
      return;
    }
    try {
      setDbBusy(true);
      const fileBase = safeFilename(`${selectedSupplier.name || "supplier"}-lista-ordine`);
      const labels = {
        title: t(lang, "app.supplierOrderPdfTitle"),
        code: t(lang, "app.supplierOrderPdfColCode"),
        name: t(lang, "app.supplierOrderPdfColName"),
        residual: t(lang, "app.supplierOrderPdfColResidual"),
        toOrder: t(lang, "app.supplierOrderPdfColToOrder"),
      };
      const meta = `${selectedSupplier.name || "-"} - ${new Date().toLocaleDateString(locale)}`;
      await exportSupplierOrderListPdf(
        supplierProducts.map((product) => ({
          code: product.supplierCode || "",
          name: product.name || "",
        })),
        labels,
        meta,
        `${fileBase}.pdf`
      );
      setDbStatus(t(lang, "status.supplierOrderPdfExported", { count: supplierProducts.length }));
    } catch {
      setDbStatus(t(lang, "status.supplierOrderPdfExportError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  /**
   * Enregistre la fiche à l'écran. Si elle a changé en base depuis sa lecture, la personne choisit :
   * garder sa version, ou reprendre celle qui est enregistrée (kept = false).
   */
  async function persistFiche(): Promise<{ kept: boolean; saved: FicheTechnique }> {
    let kept = true;
    let saved: FicheTechnique;
    try {
      saved = { ...fiche, revision: await saveFicheToDb(fiche) };
    } catch (error) {
      if (!(error instanceof ApiError && error.code === "conflict")) throw error;
      kept = confirm(t(lang, "confirm.ficheConflict"));
      saved = kept
        ? { ...fiche, revision: await saveFicheToDb({ ...fiche, revision: undefined }) }
        : { ...newFiche(), ...(await loadFicheFromDb(fiche.id)) };
    }
    setFiche((prev) => (prev.id !== saved.id ? prev : kept ? { ...prev, revision: saved.revision } : saved));
    lastDbSnapshotRef.current = JSON.stringify(saved);
    return { kept, saved };
  }

  async function onSaveDb() {
    try {
      setDbBusy(true);
      const { kept } = await persistFiche();
      setDbStatus(t(lang, kept ? "status.savedDb" : "status.ficheReloaded"));
      if (kept) completeOnboardingStep("fiche");
    } catch {
      setDbStatus(t(lang, "status.dbServerError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  /** Enregistre puis valide exactement ce qui est à l'écran ; l'API refuse si la fiche a changé ailleurs. */
  async function onValidateFiche() {
    try {
      setDbBusy(true);
      const { kept, saved } = await persistFiche();
      if (!kept) {
        setDbStatus(t(lang, "status.ficheReloaded"));
        return;
      }
      const validation = await validateFiche(saved.id, safetyFingerprint(saved));
      setFiche((prev) => (prev.id === saved.id ? { ...prev, validation } : prev));
      lastDbSnapshotRef.current = JSON.stringify({ ...saved, validation });
      setDbStatus(t(lang, "status.ficheValidated"));
      completeOnboardingStep("fiche");
    } catch (error) {
      const conflict = error instanceof ApiError && error.code === "conflict";
      setDbStatus(t(lang, conflict ? "status.ficheValidateConflict" : "status.ficheValidateError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onOpenProposals() {
    setDbBusy(true);
    const canLeave = await autoSaveBeforeLeave();
    setDbBusy(false);
    if (!canLeave) return;
    setView("proposals");
    setDbStatus("");
  }

  /** Une proposition a modifié la fiche ouverte dans l'éditeur : on la relit. */
  async function onProposalApplied(ficheId: string) {
    if (ficheId !== fiche.id) return;
    try {
      const fresh = { ...newFiche(), ...(await loadFicheFromDb(ficheId)) };
      setFiche(fresh);
      lastDbSnapshotRef.current = JSON.stringify(fresh);
    } catch {
      // L'ancienne version reste à l'écran ; l'enregistrer signalera le conflit.
    }
  }

  async function onOpenLibrary() {
    try {
      setDbBusy(true);
      const canLeave = await autoSaveBeforeLeave();
      if (!canLeave) return;
      const items = await listFichesFromDb();
      setLibrary(items);
      setLibraryArchived(false);
      setView("library");
      setDbStatus("");
    } catch {
      setDbStatus(t(lang, "status.libraryLoadError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onSelectFromLibrary(item: FicheListItem) {
    try {
      setDbBusy(true);
      const loaded = await loadFicheFromDb(item.id);
      const merged = { ...newFiche(), ...loaded, updatedAt: new Date().toISOString() };
      setFiche(merged);
      lastDbSnapshotRef.current = JSON.stringify(merged);
      setView("editor");
      setDbStatus("");
      completeOnboardingStep("example");
      return true;
    } catch {
      setDbStatus(t(lang, "status.ficheLoadError"), "error");
      return false;
    } finally {
      setDbBusy(false);
    }
  }

  async function onSelectFromLibraryOrdered(item: FicheListItem, orderedItems: FicheListItem[], index: number) {
    const ok = await onSelectFromLibrary(item);
    if (!ok) return;
    setEditorNavContext({
      source: "library",
      ids: orderedItems.map((x) => x.id),
      index,
      sort: librarySort,
    });
  }

  async function onNavigateEditor(offset: -1 | 1) {
    if (!editorNavContext) return;
    const nextIndex = editorNavContext.index + offset;
    if (nextIndex < 0 || nextIndex >= editorNavContext.ids.length) return;
    try {
      setDbBusy(true);
      const canLeave = await autoSaveBeforeLeave();
      if (!canLeave) return;
      const nextId = editorNavContext.ids[nextIndex];
      const loaded = await loadFicheFromDb(nextId);
      const merged = { ...newFiche(), ...loaded, updatedAt: new Date().toISOString() };
      setFiche(merged);
      lastDbSnapshotRef.current = JSON.stringify(merged);
      setView("editor");
      setEditorNavContext((prev) => (prev ? { ...prev, index: nextIndex } : prev));
      setDbStatus("");
    } catch {
      setDbStatus(t(lang, "status.ficheLoadError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onDeleteFromLibrary(item: FicheListItem) {
    if (!confirm(t(lang, "confirm.deleteFiche", { title: item.title || t(lang, "app.untitled") }))) return;
    try {
      setDbBusy(true);
      await deleteFicheFromDb(item.id);
      setLibrary((prev) => prev.filter((f) => f.id !== item.id));
    } catch {
      setDbStatus(t(lang, "status.deleteFicheError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onToggleLibraryArchives() {
    try {
      setDbBusy(true);
      const next = !libraryArchived;
      setLibrary(await listFichesFromDb(next ? "only" : undefined));
      setLibraryArchived(next);
      setDbStatus("");
    } catch {
      setDbStatus(t(lang, "status.libraryLoadError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onArchiveFromLibrary(item: FicheListItem, archived: boolean) {
    const title = item.title || t(lang, "app.untitled");
    try {
      setDbBusy(true);
      const { usedBy } = await setFicheArchived(item.id, archived);
      setLibrary((prev) => prev.filter((f) => f.id !== item.id));
      let message = t(lang, archived ? "status.ficheArchived" : "status.ficheRestored", { title });
      if (archived && usedBy.length > 0) {
        message += ` ${t(lang, "status.archivedStillUsed", { fiches: usedBy.map((f) => f.title || f.id).join(", ") })}`;
      }
      setDbStatus(message);
    } catch {
      setDbStatus(t(lang, "status.archiveError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onExportAllFiches() {
    try {
      setDbBusy(true);
      const items = library.length > 0 ? library : await listFichesFromDb();
      if (items.length === 0) {
        setDbStatus(t(lang, "status.noFicheToExport"), "error");
        return;
      }

      const loaded = await Promise.all(
        items.map(async (item) => {
          try {
            return await loadFicheFromDb(item.id);
          } catch {
            return null;
          }
        })
      );
      const fiches = loaded.filter((item): item is FicheTechnique => item !== null);

      if (fiches.length === 0) {
        setDbStatus(t(lang, "status.noFicheLoadable"), "error");
        return;
      }

      const fichesWithResolvedPrices = await Promise.all(
        fiches.map(async (entry) => {
          const localPriceIndex = await loadPriceIndex(entry.ingredients ?? []);
          const normalizeExportUnit = (value: string | null): FicheTechnique["ingredients"][number]["unitPriceUnit"] => {
            if (!value) return undefined;
            const unit = value.toLowerCase();
            if (unit === "kg" || unit === "g" || unit === "l" || unit === "ml" || unit === "cl" || unit === "pc") {
              return unit;
            }
            return undefined;
          };
          const ingredients = (entry.ingredients ?? []).map((ing) => {
            if (ing.subFicheId) return { ...ing, unitPrice: undefined, unitPriceUnit: undefined };
            const match = priceFromIndex(localPriceIndex, ing);
            if (!match) return ing;
            // The current catalog price wins over the price stored on the line when it was linked.
            return {
              ...ing,
              unitPrice: match.unitPrice ?? ing.unitPrice ?? undefined,
              unitPriceUnit: normalizeExportUnit(match.unit) ?? ing.unitPriceUnit,
              supplierCode: match.supplierCode ?? ing.supplierCode ?? undefined,
            };
          });
          return { ...entry, ingredients };
        })
      );

      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const envelope = buildExportEnvelopeV11(fichesWithResolvedPrices, lang);
      downloadJson(envelope, `fiches-techniques-${stamp}.json`);
      setDbStatus(t(lang, "status.exportedAllJson", { count: fichesWithResolvedPrices.length }));
    } catch {
      setDbStatus(t(lang, "status.exportAllError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onExportAllFichesPdfZip() {
    try {
      setDbBusy(true);
      const items = library.length > 0 ? library : await listFichesFromDb();
      if (items.length === 0) {
        setDbStatus(t(lang, "status.noFicheToExport"), "error");
        return;
      }

      const loaded = await Promise.all(
        items.map(async (item) => {
          try {
            return await loadFicheFromDb(item.id);
          } catch {
            return null;
          }
        })
      );
      const fiches = loaded.filter((item): item is FicheTechnique => item !== null);
      if (fiches.length === 0) {
        setDbStatus(t(lang, "status.noFicheLoadable"), "error");
        return;
      }

      const files: Array<{ name: string; data: Blob }> = [];
      const usedNames = new Set<string>();

      for (let i = 0; i < fiches.length; i += 1) {
        const current = fiches[i];
        setDbStatus(t(lang, "status.exportPdfProgress", { current: i + 1, total: fiches.length }));

        const wrapper = document.createElement("div");
        wrapper.style.position = "fixed";
        wrapper.style.left = "-99999px";
        wrapper.style.top = "0";
        wrapper.style.width = "210mm";
        wrapper.style.backgroundColor = "#ffffff";
        document.body.appendChild(wrapper);
        const root = createRoot(wrapper);

        try {
          const localPriceIndex = await loadPriceIndex(current.ingredients);
          const localSubCosts = await loadSubRecipeCosts(current);
          const getLocalPrice = (ing: FicheTechnique["ingredients"][number]) =>
            priceWithSubRecipes(localPriceIndex, localSubCosts, ing);

          root.render(
            <div className="preview-inner">
              <FichePreview fiche={current} lang={lang} getPriceForIngredient={getLocalPrice} subRecipeCosts={localSubCosts} />
            </div>
          );

          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          });

          const renderTarget = wrapper.querySelector(".preview-inner");
          if (!renderTarget || !(renderTarget instanceof HTMLElement)) continue;

          const pdfBlob = await renderElementToA4PdfBlob(renderTarget);
          const baseRaw = current.title?.trim() ? current.title : `fiche-${i + 1}`;
          const baseSafe = safeFilename(baseRaw) || `fiche-${i + 1}`;
          let fileName = `${baseSafe}.pdf`;
          if (usedNames.has(fileName)) {
            let suffix = 2;
            while (usedNames.has(`${baseSafe}-${suffix}.pdf`)) suffix += 1;
            fileName = `${baseSafe}-${suffix}.pdf`;
          }
          usedNames.add(fileName);
          files.push({ name: fileName, data: pdfBlob });
        } catch {
          // Continua l'export sulle altre fiches.
        } finally {
          root.unmount();
          wrapper.remove();
        }
      }

      if (files.length === 0) {
        setDbStatus(t(lang, "status.exportPdfNone"), "error");
        return;
      }

      setDbStatus(t(lang, "status.zipCreating"));
      const zipBlob = await createZipBlob(files);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      downloadBlob(zipBlob, `fiches-techniques-pdf-${stamp}.zip`);
      setDbStatus(t(lang, "status.exportedPdfZip", { count: files.length }));
    } catch {
      setDbStatus(t(lang, "status.exportPdfZipError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  const normalize = normalizeName;

  async function onImportSupplierCsv(files: FileList | null) {
    if (!files || files.length === 0) return;

    try {
      setImportBusy(true);
      setImportStatus(t(lang, "status.importRunning"));
      setDbStatus("");

      const rows: SupplierCsvItem[] = [];
      for (const file of Array.from(files)) rows.push(...parseSupplierCsv(await readFileText(file)));
      if (rows.length === 0) {
        setImportStatus(t(lang, "status.importNoValidRows"));
        return;
      }

      const result = await importSupplierCsvItems(
        rows,
        {
          listSuppliers,
          listSupplierProducts,
          upsertSupplier,
          upsertSupplierProduct,
          confirm: (message) => window.confirm(message),
        },
        lang
      );

      const updatedSuppliers = await listSuppliers();
      setSuppliers(updatedSuppliers);
      if (view === "supplierDetail" && selectedSupplier) {
        const match =
          updatedSuppliers.find((s) => s.id === selectedSupplier.id) ||
          updatedSuppliers.find((s) => normalize(s.name) === normalize(selectedSupplier.name));
        if (match) {
          await onOpenSupplierDetail(match);
        }
      }

      if (result.suppliers > 0) completeOnboardingStep("supplier");
      if (result.imported > 0) completeOnboardingStep("products");
      setImportStatus(
        t(lang, "status.importDone", {
          imported: result.imported,
          suppliers: result.suppliers,
          suffix: result.notes ? ` ${result.notes}` : "",
        })
      );
    } catch {
      setImportStatus(t(lang, "status.importError"));
    } finally {
      setImportBusy(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  async function syncFicheFromSuppliers() {
    const ingredients = fiche.ingredients;
    if (ingredients.length === 0) return;

    try {
      setDbBusy(true);
      const updatedIngredients = await linkIngredientsToCatalog(
        ingredients,
        await listSuppliers(),
        listSupplierProducts
      );

      setFiche((prev) => ({
        ...prev,
        ingredients: updatedIngredients,
        updatedAt: new Date().toISOString(),
      }));
      setDbStatus(t(lang, "status.syncPricesDone"));
    } catch {
      setDbStatus(t(lang, "status.syncPricesError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onOpenSuppliers() {
    try {
      setDbBusy(true);
      const canLeave = await autoSaveBeforeLeave();
      if (!canLeave) return;
      const items = await listSuppliers();
      setSuppliers(items);
      setSupplierQuery("");
      setView("suppliers");
      setDbStatus("");
    } catch {
      setDbStatus(t(lang, "status.suppliersLoadError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onOpenSettings() {
    try {
      setDbBusy(true);
      const canLeave = await autoSaveBeforeLeave();
      if (!canLeave) return;
      setView("settings");
      setDbStatus("");
    } finally {
      setDbBusy(false);
    }
  }

  async function onOpenProducts() {
    try {
      setDbBusy(true);
      const canLeave = await autoSaveBeforeLeave();
      if (!canLeave) return;
      const items = await listSuppliers();
      const products = await Promise.all(items.map((s) => listSupplierProducts(s.id)));
      const flat = items.flatMap((s, idx) =>
        products[idx].map((p) => ({
          id: p.id,
          name: p.name,
          supplierId: p.supplierId,
          supplierName: s.name,
          unitPrice: p.unitPrice == null ? null : Number(p.unitPrice),
          unit: p.unit ?? null,
          updatedAt: p.updatedAt,
        }))
      );
      flat.sort((a, b) => {
        const nameCmp = a.name.localeCompare(b.name);
        if (nameCmp !== 0) return nameCmp;
        return a.supplierName.localeCompare(b.supplierName);
      });
      setAllProducts(flat);
      setView("products");
      setDbStatus("");
    } catch {
      setDbStatus(t(lang, "status.productsLoadError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onOpenSupplierDetail(supplier: Supplier) {
    try {
      setDbBusy(true);
      const items = (await listSupplierProducts(supplier.id)).sort((a, b) => a.name.localeCompare(b.name));
      setSelectedSupplier(supplier);
      setSupplierNameEdit(supplier.name);
      setSupplierProducts(items);
        setSupplierProductEdits(Object.fromEntries(items.map((p) => [p.id, productEditFrom(p)])));
        setNewProduct(EMPTY_NEW_PRODUCT);
        setSupplierProductQuery("");
        setView("supplierDetail");
      } catch {
        setDbStatus(t(lang, "status.supplierListLoadError"), "error");
      } finally {
        setDbBusy(false);
    }
  }

  async function onAddSupplier() {
    const name = newSupplierName.trim();
    if (!name) return;
    try {
      setDbBusy(true);
      const created = await upsertSupplier(name);
      setSuppliers((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      completeOnboardingStep("supplier");
      setNewSupplierName("");
    } catch {
      setDbStatus(t(lang, "status.supplierSaveError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  // Fusion d'un doublon (propriétaire et administrateurs) : la fenêtre choisit l'élément gardé.
  const [mergeRequest, setMergeRequest] = useState<
    | { kind: "supplier"; source: { id: string; name: string } }
    | { kind: "product"; source: { id: string; name: string } }
    | null
  >(null);

  async function onConfirmMerge(targetId: string) {
    const request = mergeRequest;
    setMergeRequest(null);
    if (!request) return;
    try {
      setDbBusy(true);
      if (request.kind === "supplier") {
        const result = await mergeSupplier(request.source.id, targetId);
        setSuppliers(await listSuppliers());
        setDbStatus(t(lang, "status.supplierMerged", { name: request.source.name, fiches: result.fichesUpdated }));
      } else if (selectedSupplier) {
        const result = await mergeSupplierProduct(selectedSupplier.id, request.source.id, targetId);
        const items = await listSupplierProducts(selectedSupplier.id);
        setSupplierProducts(items);
        setSupplierProductEdits((prev) => {
          const next = { ...prev };
          delete next[request.source.id];
          return next;
        });
        setDbStatus(t(lang, "status.productMerged", { name: request.source.name, fiches: result.fichesUpdated }));
      }
      // La fiche ouverte a été enregistrée en quittant l'éditeur ; la fusion a pu modifier ses
      // ingrédients en base : on la relit, sinon un nouvel enregistrement remettrait le doublon.
      try {
        const fresh = { ...newFiche(), ...(await loadFicheFromDb(fiche.id)) };
        setFiche(fresh);
        lastDbSnapshotRef.current = JSON.stringify(fresh);
        await rebuildPriceIndex(fresh.ingredients);
      } catch {
        await rebuildPriceIndex(fiche.ingredients); // fiche jamais enregistrée : rien à relire
      }
    } catch {
      setDbStatus(t(lang, "status.mergeError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onDeleteSupplier(supplier: Supplier) {
    if (!confirm(t(lang, "confirm.deleteSupplier", { name: supplier.name }))) return;
    try {
      setDbBusy(true);
      await deleteSupplier(supplier.id);
      setSuppliers((prev) => prev.filter((s) => s.id !== supplier.id));
      if (selectedSupplier?.id === supplier.id) {
        setSelectedSupplier(null);
        setSupplierProducts([]);
        setView("suppliers");
      }
      setDbStatus(t(lang, "status.supplierDeleted"));
    } catch {
      setDbStatus(t(lang, "status.supplierDeleteError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onAddSupplierProduct() {
    if (!selectedSupplier) return;
    const name = newProduct.name.trim();
    if (!name) return;
    const supplierCode = newProduct.code.trim() || null;
    const sourcePrice = newProduct.sourcePrice === "" ? null : Number(newProduct.sourcePrice);
    const sourceUnit = newProduct.sourceUnit || null;
    const unitPrice = newProduct.price === "" ? null : Number(newProduct.price);
    const unit = newProduct.unit || null;
    try {
      setDbBusy(true);
      const created = await upsertSupplierProduct(
        selectedSupplier.id,
        name,
        supplierCode,
        sourcePrice,
        sourceUnit,
        unitPrice,
        unit
      );
      setSupplierProducts((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      if (created.unitPrice != null) completeOnboardingStep("products");
      setSupplierProductEdits((prev) => ({ ...prev, [created.id]: productEditFrom(created) }));
      setNewProduct(EMPTY_NEW_PRODUCT);
    } catch {
      setDbStatus(t(lang, "status.productSaveError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onUpdateSupplierProduct(
    productId: string,
    supplierCode: string | null,
    sourcePrice: number | null,
    sourceUnit: string | null,
    unitPrice: number | null,
    unit: string | null
  ) {
    if (!selectedSupplier) return;
    try {
      setDbBusy(true);
      const updated = await updateSupplierProduct(
        selectedSupplier.id,
        productId,
        supplierCode,
        sourcePrice,
        sourceUnit,
        unitPrice,
        unit
      );
      setSupplierProducts((prev) =>
        prev
          .map((p) => (p.id === productId ? updated : p))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
      // Le nom en cours de saisie n'est pas écrasé : il s'enregistre à part.
      setSupplierProductEdits((prev) => ({
        ...prev,
        [productId]: { ...productEditFrom(updated), name: prev[productId]?.name ?? updated.name },
      }));
      await rebuildPriceIndex(fiche.ingredients);
      setDbStatus(t(lang, "status.productPriceUpdated"));
    } catch {
      setDbStatus(t(lang, "status.productUpdateError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onSaveSupplierProduct(product: SupplierProduct) {
    const edit = supplierProductEdits[product.id];
    const nextName = (edit?.name ?? product.name).trim();
    const nextSupplierCode = (edit?.supplierCode ?? product.supplierCode ?? "").trim() || null;
    const nextSourcePrice =
      edit?.sourcePrice == null || edit.sourcePrice === "" ? null : Number(edit.sourcePrice);
    const nextSourceUnit = edit?.sourceUnit ? edit.sourceUnit : null;
    const nextUnitPrice =
      edit?.unitPrice == null || edit.unitPrice === "" ? null : Number(edit.unitPrice);
    const nextUnit = edit?.unit ? edit.unit : null;

    const nameChanged = nextName && nextName !== product.name;
    const codeChanged = (product.supplierCode ?? null) !== nextSupplierCode;
    const sourcePriceChanged = (product.sourcePrice ?? null) !== (nextSourcePrice ?? null);
    const sourceUnitChanged = (product.sourceUnit ?? null) !== (nextSourceUnit ?? null);
    const priceChanged = (product.unitPrice ?? null) !== (nextUnitPrice ?? null);
    const unitChanged = (product.unit ?? null) !== (nextUnit ?? null);

    if (nameChanged) {
      await onRenameSupplierProduct(product.id, nextName);
    }
    if (codeChanged || sourcePriceChanged || sourceUnitChanged || priceChanged || unitChanged) {
      await onUpdateSupplierProduct(product.id, nextSupplierCode, nextSourcePrice, nextSourceUnit, nextUnitPrice, nextUnit);
    }
  }

  async function onDeleteSupplierProduct(productId: string) {
    if (!selectedSupplier) return;
    if (!confirm(t(lang, "confirm.deleteProduct"))) return;
    try {
      setDbBusy(true);
      await deleteSupplierProduct(selectedSupplier.id, productId);
      setSupplierProducts((prev) => prev.filter((p) => p.id !== productId));
      setSupplierProductEdits((prev) => {
        const next = { ...prev };
        delete next[productId];
        return next;
      });
    } catch {
      setDbStatus(t(lang, "status.productDeleteError"), "error");
    } finally {
      setDbBusy(false);
    }
  }

  async function onRenameSupplier(nextName: string) {
    if (!selectedSupplier) return;
    const name = nextName.trim();
    if (!name || name === selectedSupplier.name) return;
    try {
      setDbBusy(true);
      const updated = await renameSupplier(selectedSupplier.id, name);
      setSelectedSupplier(updated);
      setSuppliers((prev) =>
        prev
          .map((s) => (s.id === updated.id ? updated : s))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
      setDbStatus(t(lang, "status.supplierRenamed"));
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setDbStatus(message || t(lang, "status.supplierRenameError"), "error");
      setSupplierNameEdit(selectedSupplier.name);
    } finally {
      setDbBusy(false);
    }
  }

  async function onRenameSupplierProduct(productId: string, nextName: string) {
    if (!selectedSupplier) return;
    const name = nextName.trim();
    if (!name) return;
    const current = supplierProducts.find((p) => p.id === productId);
    if (!current || current.name === name) return;
    try {
      setDbBusy(true);
      const updated = await renameSupplierProduct(selectedSupplier.id, productId, name);
      setSupplierProducts((prev) =>
        prev
          .map((p) => (p.id === productId ? updated : p))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
      setSupplierProductEdits((prev) => ({ ...prev, [productId]: productEditFrom(updated) }));
      await rebuildPriceIndex(fiche.ingredients);
      setDbStatus(t(lang, "status.productRenamed"));
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setDbStatus(message || t(lang, "status.productRenameError"), "error");
      setSupplierProductEdits((prev) => ({
        ...prev,
        [productId]: {
          name: current?.name ?? prev[productId]?.name ?? "",
          supplierCode: prev[productId]?.supplierCode ?? "",
          sourcePrice: prev[productId]?.sourcePrice ?? "",
          sourceUnit: prev[productId]?.sourceUnit ?? "",
          unitPrice: prev[productId]?.unitPrice ?? "",
          unit: prev[productId]?.unit ?? "",
        },
      }));
    } finally {
      setDbBusy(false);
    }
  }


  const locale = localeByLang[lang];
  const langFlag: Record<Lang, string> = { it: "IT", fr: "FR", en: "EN" };

  const ficheHasContent = (data: FicheTechnique) => {
    if (data.title.trim() || data.category?.trim() || data.notes?.trim()) return true;
    if (data.ingredients.some((ing) => ing.name.trim() || ing.qty.trim() || ing.note?.trim())) return true;
    if (data.steps.some((step) => step.trim())) return true;
    if (data.foodSafety?.service || data.foodSafety?.controls?.length) return true;
    if (data.allergens.some((al) => al.trim())) return true;
    if (data.equipment.some((eq) => eq.trim())) return true;
    return false;
  };

  const autoSaveBeforeLeave = async () => {
    if (view !== "editor") return true;
    if (!ficheHasContent(fiche)) return true;
    const snapshot = JSON.stringify(fiche);
    if (snapshot === lastDbSnapshotRef.current) return true;
    try {
      await persistFiche();
      return true;
    } catch {
      setDbStatus(t(lang, "status.autoSaveError"), "error");
      return false;
    }
  };
  // Un lien d'invitation (ou de nouveau mot de passe) ouvre toujours le portail, même avec une session ouverte.
  if (authState !== "authenticated" || pendingInvite) {
    return (
      <AuthPortal
        lang={lang}
        checking={authState === "checking"}
        initialError={authError}
        registrationEnabled={apiAuthOptions.registrationEnabled}
        legacyLoginEnabled={apiAuthOptions.legacyLoginEnabled}
        passwordResetEnabled={apiAuthOptions.passwordResetEnabled}
        onLangChange={setLang}
        onAuthenticated={() => window.location.reload()}
      />
    );
  }

  return (
    <div className={`app ${compactMode ? "app--compact" : ""}`}>
      <div className="app-scale">
        <header className="topbar no-print">
          <div className="topbar-head">
          <div className="topbar-spacer" aria-hidden="true" />
          <div className="brand">
            <img className="brand-logo-image" src="/chefside-logo.svg" alt="Chef Side" />
          </div>
          <div className="topbar-controls">
            <button
              className={`btn btn-outline compact-toggle ${compactMode ? "compact-toggle--active" : ""}`}
              aria-pressed={compactMode}
              onClick={() => setCompactMode((prev) => !prev)}
              title={compactMode ? t(lang, "app.compactOn") : t(lang, "app.compactOff")}
            >
              {compactMode ? t(lang, "app.compactOn") : t(lang, "app.compactOff")}
            </button>
            <div className="lang-switch">
              <span className="lang-flag" aria-hidden="true">{langFlag[lang]}</span>
              <select
                className="input lang-select"
                value={lang}
                aria-label="Language"
                onChange={(e) => setLang(e.target.value as Lang)}
              >
                <option value="en">English</option>
                <option value="fr">Français</option>
                <option value="it">Italiano</option>
              </select>
            </div>
            <a
              className="btn btn-ghost"
              href={(() => {
                // Contexte utile pour répondre, sans données des fiches.
                const body = [
                  "",
                  "",
                  "---",
                  `${t(lang, "help.mailContext")}`,
                  `Organisation : ${apiSession?.tenant.name || "-"}`,
                  `Écran : ${view}`,
                  `Langue : ${lang}`,
                  `Navigateur : ${navigator.userAgent}`,
                ].join("\n");
                return `mailto:michele.valsania@chefside.fr?subject=${encodeURIComponent(
                  "Fiches-Recettes – question"
                )}&body=${encodeURIComponent(body)}`;
              })()}
            >
              {t(lang, "help.ask")}
            </a>
            {apiSession?.user ? (
              <button className="btn btn-ghost" type="button" onClick={() => setPasswordOpen(true)}>
                {t(lang, "app.password")}
              </button>
            ) : null}
            <button className="btn btn-outline" onClick={onLogout} title={apiSession?.tenant.name || ""}>
              {t(lang, "app.logout")}
            </button>
          </div>
        </div>

        <div className="toolbar">
          <button
            data-tour="new-fiche"
            className={`btn btn-outline nav-btn ${view === "editor" ? "nav-btn--active" : ""}`}
            aria-current={view === "editor" ? "page" : undefined}
            onClick={() => {
              setFiche(newFiche());
              setEditorNavContext(null);
              setView("editor");
              setDbStatus(t(lang, "status.newFiche"));
            }}
          >
            {t(lang, "app.newFiche")}
          </button>

          <button
            data-tour="library"
            className={`btn btn-outline nav-btn ${view === "library" ? "nav-btn--active" : ""}`}
            aria-current={view === "library" ? "page" : undefined}
            onClick={onOpenLibrary}
            disabled={dbBusy}
          >
            {t(lang, "app.library")}
          </button>

          <button
            data-tour="suppliers"
            className={`btn btn-outline nav-btn ${view === "suppliers" || view === "supplierDetail" ? "nav-btn--active" : ""}`}
            aria-current={(view === "suppliers" || view === "supplierDetail") ? "page" : undefined}
            onClick={onOpenSuppliers}
            disabled={dbBusy}
          >
            {t(lang, "app.suppliers")}
          </button>

          <button
            className={`btn btn-outline nav-btn ${view === "products" ? "nav-btn--active" : ""}`}
            aria-current={view === "products" ? "page" : undefined}
            onClick={onOpenProducts}
            disabled={dbBusy}
          >
            {t(lang, "app.products")}
          </button>

          {proposalCount > 0 || view === "proposals" ? (
            <button
              data-tour="proposals"
              className={`btn btn-outline nav-btn ${view === "proposals" ? "nav-btn--active" : ""}`}
              aria-current={view === "proposals" ? "page" : undefined}
              onClick={() => void onOpenProposals()}
              disabled={dbBusy}
            >
              {t(lang, "app.proposals", { count: proposalCount })}
            </button>
          ) : null}

          {tenantSettings?.canManage ? (
            <button
              className={`btn btn-outline nav-btn ${view === "settings" ? "nav-btn--active" : ""}`}
            aria-current={view === "settings" ? "page" : undefined}
              onClick={onOpenSettings}
              disabled={dbBusy}
            >
              {t(lang, "app.settings")}
            </button>
          ) : null}

          {view === "editor" ? (
            <div className="fiche-actions">
              <button data-tour="save-fiche" className="btn btn-outline btn-fiche" onClick={onSaveDb} disabled={dbBusy}>
                {t(lang, "app.saveDb")}
              </button>
              <div className="fiche-nav-group">
                <button
                  className="btn btn-outline btn-fiche"
                  onClick={() => onNavigateEditor(-1)}
                  disabled={dbBusy || !editorNavContext || editorNavContext.index <= 0}
                  title={t(lang, "app.prevFiche")}
                >
                  {"<"}
                </button>
                <button
                  className="btn btn-outline btn-fiche"
                  onClick={() => onNavigateEditor(1)}
                  disabled={
                    dbBusy ||
                    !editorNavContext ||
                    editorNavContext.index >= editorNavContext.ids.length - 1
                  }
                  title={t(lang, "app.nextFiche")}
                >
                  {">"}
                </button>
                {editorNavContext ? (
                  <span className="fiche-nav-position">
                    {editorNavContext.index + 1}/{editorNavContext.ids.length}
                  </span>
                ) : null}
              </div>

              <button
                className="btn btn-outline btn-fiche"
                onClick={() => {
                  completeOnboardingStep("export");
                  window.print();
                }}
              >
                {t(lang, "app.print")}
              </button>

              <button data-tour="export-fiche" className="btn btn-outline btn-fiche" onClick={onExportPdfOneClick} disabled={dbBusy}>
                {t(lang, "app.exportPdf")}
              </button>

              <button
                className="btn btn-outline btn-fiche"
                onClick={() => {
                  downloadJson(fiche, `${fileNameBase}.json`);
                  setDbStatus(t(lang, "status.fileDownloaded", { name: `${fileNameBase}.json` }));
                  completeOnboardingStep("export");
                }}
              >
                {t(lang, "app.exportJson")}
              </button>

              <label className="btn btn-outline btn-fiche file-button">
                <input
                  type="file"
                  accept="application/json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onImportJson(f);
                    e.currentTarget.value = "";
                  }}
                />
                {t(lang, "app.importJson")}
              </label>
            </div>

          ) : null}
        </div>
      </header>

      <Notice lang={lang} notice={notice} busy={dbBusy} onClose={closeNotice} />

      <main className="layout">
        {view === "editor" ? (
          <>
            <section className="editor" data-tour="fiche-editor">
              <FicheForm
                key={categoriesVersion}
                fiche={fiche}
                lang={lang}
                onChange={onFicheChange}
                getPriceForIngredient={getPriceForIngredient}
                onPriceIndexRefresh={(ingredients) => rebuildPriceIndex(ingredients ?? fiche.ingredients)}
                subRecipeCosts={subRecipeCosts}
                onCatalogCreated={onCatalogCreated}
                canValidate={Boolean(tenantSettings?.canManage)}
                validating={dbBusy}
                onValidate={() => void onValidateFiche()}
              />
            </section>

            <section className="preview">
              <div ref={previewRef} className="preview-inner">
                <FichePreview
                  fiche={fiche}
                  lang={lang}
                  getPriceForIngredient={getPriceForIngredient}
                  subRecipeCosts={subRecipeCosts}
                  onFoodCostComplete={onFoodCostComplete}
                />
              </div>
            </section>
          </>
        ) : view === "library" ? (
          <LibraryPage
            lang={lang}
            locale={locale}
            items={library}
            archived={libraryArchived}
            query={libraryQuery}
            onQueryChange={setLibraryQuery}
            categoryQuery={libraryCategoryQuery}
            onCategoryQueryChange={setLibraryCategoryQuery}
            sort={librarySort}
            onSortChange={setLibrarySort}
            searchRef={librarySearchRef}
            busy={dbBusy}
            importBusy={importBusy}
            onToggleArchives={onToggleLibraryArchives}
            onExportAllJson={onExportAllFiches}
            onExportAllPdfZip={onExportAllFichesPdfZip}
            onBack={async () => {
              await syncFicheFromSuppliers();
              setView("editor");
            }}
            onOpen={onSelectFromLibraryOrdered}
            onArchive={onArchiveFromLibrary}
            onDelete={onDeleteFromLibrary}
          />
        ) : view === "suppliers" ? (
          <SuppliersPage
            lang={lang}
            locale={locale}
            suppliers={suppliers}
            query={supplierQuery}
            onQueryChange={setSupplierQuery}
            newSupplierName={newSupplierName}
            onNewSupplierNameChange={setNewSupplierName}
            searchRef={supplierSearchRef}
            importInputRef={importInputRef}
            importStatus={importStatus}
            busy={dbBusy}
            importBusy={importBusy}
            canMerge={Boolean(tenantSettings?.canManage)}
            onImportCsv={onImportSupplierCsv}
            onAddSupplier={onAddSupplier}
            onOpenSupplier={onOpenSupplierDetail}
            onMergeSupplier={(supplier) =>
              setMergeRequest({ kind: "supplier", source: { id: supplier.id, name: supplier.name } })
            }
            onDeleteSupplier={onDeleteSupplier}
            onBack={async () => {
              await syncFicheFromSuppliers();
              setView("editor");
            }}
          />
        ) : view === "proposals" ? (
          <ProposalsPage
            lang={lang}
            canValidate={Boolean(tenantSettings?.canManage)}
            onCount={setProposalCount}
            onNotice={setDbStatus}
            onApplied={(ficheId) => void onProposalApplied(ficheId)}
          />
        ) : view === "settings" ? (
          <SettingsPage
            lang={lang}
            onBack={() => {
              setCategoriesVersion((value) => value + 1);
              setView("editor");
            }}
            onNameChange={(name) =>
              setApiSession((session) => (session ? { ...session, tenant: { ...session.tenant, name } } : session))
            }
          />
        ) : view === "products" ? (
          <ProductsPage
            lang={lang}
            locale={locale}
            products={allProducts}
            searchRef={productsSearchRef}
            onBack={() => setView("editor")}
          />
        ) : (
          <SupplierDetailPage
            lang={lang}
            products={supplierProducts}
            busy={dbBusy}
            nameEdit={supplierNameEdit}
            onNameEditChange={setSupplierNameEdit}
            onRename={onRenameSupplier}
            query={supplierProductQuery}
            onQueryChange={setSupplierProductQuery}
            searchRef={supplierProductsSearchRef}
            newProduct={newProduct}
            onNewProductChange={(patch) => setNewProduct((prev) => ({ ...prev, ...patch }))}
            onAddProduct={onAddSupplierProduct}
            edits={supplierProductEdits}
            setEdits={setSupplierProductEdits}
            onUpdateProduct={onUpdateSupplierProduct}
            onSaveProduct={onSaveSupplierProduct}
            openHistory={openPriceHistory}
            setOpenHistory={setOpenPriceHistory}
            canMerge={Boolean(tenantSettings?.canManage)}
            onMergeProduct={(product) =>
              setMergeRequest({ kind: "product", source: { id: product.id, name: product.name } })
            }
            onDeleteProduct={onDeleteSupplierProduct}
            onExportOrderPdf={onExportSupplierOrderPdf}
            onBack={() => setView("suppliers")}
          />
        )}
      </main>
      <LegalLinks lang={lang} className="app-legal no-print" />
    </div>
      {mergeRequest ? (
        <MergeDialog
          lang={lang}
          kind={mergeRequest.kind}
          source={mergeRequest.source}
          options={
            mergeRequest.kind === "supplier"
              ? suppliers.map((s) => ({ id: s.id, name: s.name }))
              : supplierProducts.map((p) => ({ id: p.id, name: p.name }))
          }
          onCancel={() => setMergeRequest(null)}
          onConfirm={onConfirmMerge}
        />
      ) : null}
      {passwordOpen ? <PasswordDialog lang={lang} onClose={() => setPasswordOpen(false)} /> : null}
      {needsCategorySetup ? (
        <CategorySetupModal
          lang={lang}
          onDone={() => {
            setTenantSettings((current) => (current ? { ...current, categoriesSetupDone: true } : current));
            setCategoriesVersion((value) => value + 1);
          }}
        />
      ) : null}
      {onboardingLoaded && !needsCategorySetup ? (
        <OnboardingHub
          lang={lang}
          progress={onboarding}
          autoStart={Boolean(apiSession?.user) && !onboarding.tourSeen && !needsCategorySetup}
          onChange={updateOnboarding}
          canManage={Boolean(tenantSettings?.canManage)}
          onShowScreen={showScreenForTour}
        />
      ) : null}
    </div>
  );
}
