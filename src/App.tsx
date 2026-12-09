import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./App.css";
import "./print.css";

import type { FicheTechnique, IngredientLine } from "./types/fiche";
import FicheForm from "./components/FicheForm";
import PriceChangesPanel from "./components/PriceChangesPanel";
import PriceHistory from "./components/PriceHistory";
import FichePreview from "./components/FichePreview";
import AuthPortal from "./components/AuthPortal";
import CategorySetupModal from "./components/CategorySetupModal";
import MergeDialog from "./components/MergeDialog";
import PasswordDialog from "./components/PasswordDialog";
import SettingsPage from "./components/SettingsPage";
import LegalLinks, { GUIDE_OPENED_EVENT, GuideLink } from "./components/LegalLinks";
import OnboardingHub, {
  type OnboardingState,
  type OnboardingStepId,
} from "./components/OnboardingHub";
import { getInitialLang, LANG_STORAGE_KEY, localeByLang, t, type Lang } from "./i18n";
import { downloadBlob, downloadJson, readJsonFile, safeFilename } from "./utils/exporters";
import { buildExportEnvelopeV11 } from "./utils/exportV11";
import { exportElementToA4Pdf, exportSupplierOrderListPdf, renderElementToA4PdfBlob } from "./utils/pdf";
import { createZipBlob } from "./utils/zip";
import {
  API_AUTH_EXPIRED_EVENT,
  checkApiSession,
  setApiToken,
  loadOnboardingProgress,
  saveOnboardingProgress,
  type ApiSession,
  type ApiAuthOptions,
} from "./utils/apiBase";
import { looksSimilar, normalizeName } from "./utils/nameMatch";
import { clearSessionData, onboardingKey, purgeLegacyDraft, readDraft, writeDraft } from "./utils/localDraft";
import {
  deleteFicheFromDb,
  listFichesFromDb,
  setFicheArchived,
  loadFicheFromDb,
  saveFicheToDb,
  type FicheListItem,
  getSettings,
  type Settings,
} from "./utils/db";
import { parseSupplierCsv, type SupplierCsvItem } from "./utils/csvImport";
import { resolveSubRecipeCosts, type SubRecipeCost } from "./utils/subRecipeCosts";
import {
  buildPriceIndex,
  linkIngredientsToCatalog,
  priceFromIndex,
  type PriceIndex,
  type PriceMatch,
} from "./utils/catalog";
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

type LibrarySort = "updated" | "alphabetical" | "publication";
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
    haccpProfiles: [],
    storageProfiles: [],
    labelHints: {
      labelType: "",
      displayName: "",
      legalName: "",
      allergenDisplayMode: "",
      allergenManualText: "",
      productionLabel: "",
      dlcLabel: "",
      showInternalLot: false,
      showSupplierLot: false,
      showTempRange: false,
      defaultStorageProfileId: "",
      qrTarget: "",
      templateHint: "",
    },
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
  });
  const [onboarding, setOnboarding] = useState<OnboardingState>({ completedSteps: [], tourSeen: false });
  const [onboardingLoaded, setOnboardingLoaded] = useState(false);
  const [fiche, setFiche] = useState<FicheTechnique>(() => newFiche());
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
  const [dbStatus, setDbStatus] = useState<string>("");
  const [dbBusy, setDbBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importStatus, setImportStatus] = useState("");
  const [view, setView] = useState<"editor" | "library" | "suppliers" | "supplierDetail" | "products" | "settings">(
    "editor"
  );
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
  const [supplierProductEdits, setSupplierProductEdits] = useState<
    Record<
      string,
      { name: string; supplierCode: string; sourcePrice: string; sourceUnit: string; unitPrice: string; unit: string }
    >
  >({});
  const [newSupplierName, setNewSupplierName] = useState("");
  const [supplierNameEdit, setSupplierNameEdit] = useState("");
  const [newProductName, setNewProductName] = useState("");
  const [newProductCode, setNewProductCode] = useState("");
  const [newProductSourcePrice, setNewProductSourcePrice] = useState("");
  const [newProductSourceUnit, setNewProductSourceUnit] = useState("");
  const [newProductPrice, setNewProductPrice] = useState("");
  const [newProductUnit, setNewProductUnit] = useState("");
  const [supplierProductQuery, setSupplierProductQuery] = useState("");
  const [allProducts, setAllProducts] = useState<
    Array<{
      id: string;
      name: string;
      supplierId: string;
      supplierName: string;
      unitPrice: number | null;
      unit: string | null;
      updatedAt: string;
    }>
  >([]);
  const [allProductsQuery, setAllProductsQuery] = useState("");
  const [priceIndex, setPriceIndex] = useState<PriceIndex>({ byProductId: {}, bySupplierKey: {} });
  const [subRecipeCosts, setSubRecipeCosts] = useState<Record<string, SubRecipeCost>>({});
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

  const showEditorForTour = useCallback(() => setView("editor"), []);

  useEffect(() => {
    if (!apiSession) {
      setTenantSettings(null);
      return;
    }
    let active = true;
    getSettings()
      .then((settings) => {
        if (active) setTenantSettings(settings);
      })
      .catch(() => undefined);
    return () => {
      active = false;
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
    await exportElementToA4Pdf(previewRef.current, `${fileNameBase}.pdf`);
    completeOnboardingStep("export");
  }

  async function onExportSupplierOrderPdf() {
    if (!selectedSupplier) return;
    if (supplierProducts.length === 0) {
      setDbStatus(t(lang, "status.noSupplierProductsToExport"));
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
      setDbStatus(t(lang, "status.supplierOrderPdfExportError"));
    } finally {
      setDbBusy(false);
    }
  }

  async function onSaveDb() {
    try {
      setDbBusy(true);
      await saveFicheToDb(fiche);
      lastDbSnapshotRef.current = JSON.stringify(fiche);
      setDbStatus(t(lang, "status.savedDb"));
      completeOnboardingStep("fiche");
    } catch {
      setDbStatus(t(lang, "status.dbServerError"));
    } finally {
      setDbBusy(false);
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
      setDbStatus(t(lang, "status.libraryLoadError"));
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
      setDbStatus(t(lang, "status.ficheLoaded"));
      completeOnboardingStep("example");
      return true;
    } catch {
      setDbStatus(t(lang, "status.ficheLoadError"));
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
      setDbStatus(t(lang, "status.ficheLoaded"));
    } catch {
      setDbStatus(t(lang, "status.ficheLoadError"));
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
      setDbStatus(t(lang, "status.deleteFicheError"));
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
      setDbStatus(t(lang, "status.libraryLoadError"));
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
      setDbStatus(t(lang, "status.archiveError"));
    } finally {
      setDbBusy(false);
    }
  }

  async function onExportAllFiches() {
    try {
      setDbBusy(true);
      const items = library.length > 0 ? library : await listFichesFromDb();
      if (items.length === 0) {
        setDbStatus(t(lang, "status.noFicheToExport"));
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
        setDbStatus(t(lang, "status.noFicheLoadable"));
        return;
      }

      const fichesWithResolvedPrices = await Promise.all(
        fiches.map(async (entry) => {
          const localPriceIndex = await buildPriceIndexForIngredients(entry.ingredients ?? []);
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
            const match = getPriceForIngredientFromIndex(localPriceIndex, ing);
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
      setDbStatus(t(lang, "status.exportAllError"));
    } finally {
      setDbBusy(false);
    }
  }

  async function onExportAllFichesPdfZip() {
    try {
      setDbBusy(true);
      const items = library.length > 0 ? library : await listFichesFromDb();
      if (items.length === 0) {
        setDbStatus(t(lang, "status.noFicheToExport"));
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
        setDbStatus(t(lang, "status.noFicheLoadable"));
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
          const localPriceIndex = await buildPriceIndexForIngredients(current.ingredients);
          const localSubCosts = await computeSubRecipeCosts(current);
          const getLocalPrice = (ing: FicheTechnique["ingredients"][number]) =>
            getPriceWithSubRecipes(localPriceIndex, localSubCosts, ing);

          root.render(
            <div className="preview-inner">
              <FichePreview fiche={current} lang={lang} getPriceForIngredient={getLocalPrice} />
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
        setDbStatus(t(lang, "status.exportPdfNone"));
        return;
      }

      setDbStatus(t(lang, "status.zipCreating"));
      const zipBlob = await createZipBlob(files);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      downloadBlob(zipBlob, `fiches-techniques-pdf-${stamp}.zip`);
      setDbStatus(t(lang, "status.exportedPdfZip", { count: files.length }));
    } catch {
      setDbStatus(t(lang, "status.exportPdfZipError"));
    } finally {
      setDbBusy(false);
    }
  }

  const normalize = normalizeName;

  const readFileText = async (file: File) => {
    const buffer = await file.arrayBuffer();
    const utf8 = new TextDecoder("utf-8").decode(buffer);
    if (/[\u00c3\u00c2\uFFFD]/.test(utf8)) {
      try {
        return new TextDecoder("windows-1252").decode(buffer);
      } catch {
        return utf8;
      }
    }
    return utf8;
  };

  async function onImportSupplierCsv(files: FileList | null) {
    if (!files || files.length === 0) return;

    try {
      setImportBusy(true);
      setImportStatus(t(lang, "status.importRunning"));
      setDbStatus("");

      const existingSuppliers = await listSuppliers();
      const suppliersByKey = new Map<string, Supplier>();
      for (const s of existingSuppliers) {
        suppliersByKey.set(normalize(s.name), s);
      }

      const allItems: SupplierCsvItem[] = [];
      for (const file of Array.from(files)) {
        const text = await readFileText(file);
        allItems.push(...parseSupplierCsv(text));
      }

      if (allItems.length === 0) {
        setImportStatus(t(lang, "status.importNoValidRows"));
        return;
      }

      const deduped = new Map<string, SupplierCsvItem>();
      for (const item of allItems) {
        const key = `${normalize(item.supplier)}::${normalize(item.product)}`;
        const previous = deduped.get(key);
        if (!previous) {
          deduped.set(key, item);
          continue;
        }
        deduped.set(key, {
          supplier: previous.supplier,
          product: previous.product,
          supplierCode: item.supplierCode ?? previous.supplierCode,
          sourcePrice: item.sourcePrice ?? previous.sourcePrice,
          sourceUnit: item.sourceUnit ?? previous.sourceUnit,
          unitPrice: item.unitPrice ?? previous.unitPrice,
          unit: item.unit ?? previous.unit,
        });
      }
      const uniqueItems = Array.from(deduped.values());

      const uniqueSuppliers = Array.from(
        new Set(uniqueItems.map((item) => item.supplier.trim()).filter(Boolean))
      );

      const supplierImportCount = new Map<string, number>();
      for (const item of uniqueItems) {
        const key = normalize(item.supplier);
        supplierImportCount.set(key, (supplierImportCount.get(key) ?? 0) + 1);
      }

      const supplierMap = new Map<string, Supplier>();
      const supplierChoice = new Map<string, Supplier | null>();
      let supplierApplyAll: boolean | null = null;
      let supplierApplyAllLabel = "";

      for (const name of uniqueSuppliers) {
        const key = normalize(name);
        const existing = suppliersByKey.get(key);
        if (existing) {
          supplierMap.set(key, existing);
          continue;
        }

        let similar: Supplier | null = null;
        for (const candidate of existingSuppliers) {
          if (looksSimilar(name, candidate.name, "supplier")) {
            similar = candidate;
            break;
          }
        }

        if (similar) {
          if (!supplierChoice.has(key)) {
            let useExisting: boolean;
            if (supplierApplyAll !== null) {
              useExisting = supplierApplyAll;
            } else {
              const count = supplierImportCount.get(key) ?? 0;
              useExisting = window.confirm(
                t(lang, "confirm.importSupplierSimilar", {
                  existing: similar.name,
                  incoming: name,
                  count,
                })
              );
              const applyAll = window.confirm(
                t(lang, "confirm.importSupplierApplyAll")
              );
              if (applyAll) {
                supplierApplyAll = useExisting;
                supplierApplyAllLabel = useExisting
                  ? t(lang, "status.importSupplierUseExistingAll")
                  : t(lang, "status.importSupplierCreateAll");
              }
            }
            supplierChoice.set(key, useExisting ? similar : null);
          }
          const chosen = supplierChoice.get(key);
          if (chosen) {
            supplierMap.set(key, chosen);
            continue;
          }
        }

        const created = await upsertSupplier(name);
        supplierMap.set(key, created);
        supplierMap.set(normalize(created.name), created);
      }

      const productsCache = new Map<string, SupplierProduct[]>();
      const productChoice = new Map<string, { useExisting: boolean; existingName?: string }>();
      let productApplyAll: boolean | null = null;
      let productApplyAllLabel = "";

      let imported = 0;
      for (const item of uniqueItems) {
        const supplierKey = normalize(item.supplier);
        const supplier = supplierMap.get(supplierKey);
        if (!supplier) continue;

        if (!productsCache.has(supplier.id)) {
          const products = await listSupplierProducts(supplier.id);
          productsCache.set(supplier.id, products);
        }

        const existingProducts = productsCache.get(supplier.id) || [];
        const productKey = normalize(item.product);
        const existingProduct = existingProducts.find((p) => normalize(p.name) === productKey);

        let productNameToUse = item.product;
        if (existingProduct && existingProduct.name !== item.product) {
          // Case-insensitive exact match: merge automatically
          productNameToUse = existingProduct.name;
        } else {
          let similarProduct: SupplierProduct | undefined;
          for (const p of existingProducts) {
            if (looksSimilar(item.product, p.name, "product")) {
              similarProduct = p;
              break;
            }
          }

          if (similarProduct) {
            const choiceKey = `${supplier.id}::${productKey}`;
            if (!productChoice.has(choiceKey)) {
              let useExisting: boolean;
              if (productApplyAll !== null) {
                useExisting = productApplyAll;
              } else {
                useExisting = window.confirm(
                  t(lang, "confirm.importProductSimilar", {
                    supplier: supplier.name,
                    existing: similarProduct.name,
                    incoming: item.product,
                    price: item.unitPrice ?? "-",
                    unit: item.unit ?? "",
                  })
                );
                const applyAll = window.confirm(
                  t(lang, "confirm.importProductApplyAll")
                );
                if (applyAll) {
                  productApplyAll = useExisting;
                  productApplyAllLabel = useExisting
                    ? t(lang, "status.importProductUpdateAll")
                    : t(lang, "status.importProductCreateAll");
                }
              }
              productChoice.set(choiceKey, {
                useExisting,
                existingName: similarProduct.name,
              });
            }
            const choice = productChoice.get(choiceKey);
            if (choice?.useExisting && choice.existingName) {
              productNameToUse = choice.existingName;
            }
          }
        }

        const existingByName = existingProducts.find(
          (p) => normalize(p.name) === normalize(productNameToUse)
        );
        const supplierCode = item.supplierCode ?? existingByName?.supplierCode ?? null;
        const sourcePrice = item.sourcePrice ?? (existingByName?.sourcePrice == null
          ? null
          : Number(existingByName.sourcePrice));
        const sourceUnit = item.sourceUnit ?? existingByName?.sourceUnit ?? null;
        const unitPrice = item.unitPrice ?? (existingByName?.unitPrice == null
          ? null
          : Number(existingByName.unitPrice));
        const unit = item.unit ?? existingByName?.unit ?? null;

        const created = await upsertSupplierProduct(
          supplier.id,
          productNameToUse,
          supplierCode,
          sourcePrice,
          sourceUnit,
          unitPrice,
          unit,
          "csv"
        );
        if (created && productsCache.has(supplier.id)) {
          const list = productsCache.get(supplier.id) || [];
          const next = list.filter((p) => p.id !== created.id);
          next.push(created);
          productsCache.set(supplier.id, next);
        }
        imported += 1;
      }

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

      const extraNotes = [supplierApplyAllLabel, productApplyAllLabel].filter(Boolean).join(" ");
      const suffix = extraNotes ? ` ${extraNotes}` : "";
      if (uniqueSuppliers.length > 0) completeOnboardingStep("supplier");
      if (imported > 0) completeOnboardingStep("products");
      setImportStatus(
        t(lang, "status.importDone", {
          imported,
          suppliers: uniqueSuppliers.length,
          suffix,
        })
      );
    } catch {
      setImportStatus(t(lang, "status.importError"));
    } finally {
      setImportBusy(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  const getPriceForIngredientFromIndex = priceFromIndex;

  const getPriceWithSubRecipes = (
    index: PriceIndex,
    subCosts: Record<string, SubRecipeCost>,
    ing: FicheTechnique["ingredients"][number]
  ): PriceMatch | null => {
    if (ing.subFicheId) {
      const cost = subCosts[ing.subFicheId];
      return cost ? { unitPrice: cost.unitPrice, unit: cost.unit, supplierCode: null } : null;
    }
    return getPriceForIngredientFromIndex(index, ing);
  };

  const getPriceForIngredient = (ing: FicheTechnique["ingredients"][number]) =>
    getPriceWithSubRecipes(priceIndex, subRecipeCosts, ing);

  const buildPriceIndexForIngredients = async (
    ingredients: FicheTechnique["ingredients"]
  ): Promise<PriceIndex> => {
    const supplierIds = new Set<string>();
    const supplierNames = new Set<string>();
    for (const ing of ingredients) {
      if (ing.supplierId) supplierIds.add(ing.supplierId);
      else if (ing.supplier?.trim()) supplierNames.add(normalize(ing.supplier));
    }

    if (supplierIds.size === 0 && supplierNames.size === 0) {
      return { byProductId: {}, bySupplierKey: {} };
    }

    const suppliersList = await listSuppliers();
    const suppliersByName = new Map(suppliersList.map((s) => [normalize(s.name), s]));
    for (const name of supplierNames) {
      const match = suppliersByName.get(name);
      if (match) supplierIds.add(match.id);
    }

    const entries = [];
    for (const id of supplierIds) {
      entries.push({
        supplierId: id,
        supplier: suppliersList.find((s) => s.id === id),
        products: await listSupplierProducts(id),
      });
    }
    return buildPriceIndex(entries);
  };

  const computeSubRecipeCosts = (target: FicheTechnique) =>
    resolveSubRecipeCosts(
      target.ingredients ?? [],
      {
        loadFiche: (id) => loadFicheFromDb(id).catch(() => null),
        buildPriceLookup: async (ingredients) => {
          const index = await buildPriceIndexForIngredients(ingredients);
          return (ing) => getPriceForIngredientFromIndex(index, ing);
        },
      },
      target.id
    );

  const rebuildPriceIndex = async (ingredients: FicheTechnique["ingredients"]) => {
    const next = await buildPriceIndexForIngredients(ingredients);
    setPriceIndex(next);
  };

  const loadPriceIndex = useEffectEvent((ingredients: FicheTechnique["ingredients"]) =>
    buildPriceIndexForIngredients(ingredients)
  );

  // Sub-recipe unit costs do not depend on quantities: recompute only when the linked fiches change.
  const loadSubRecipeCosts = useEffectEvent(() => computeSubRecipeCosts(fiche));
  const subFicheKey = fiche.ingredients.map((ing) => ing.subFicheId ?? "").join("|");

  useEffect(() => {
    let active = true;
    if (!subFicheKey.replace(/\|/g, "")) {
      setSubRecipeCosts({});
      return;
    }
    (async () => {
      try {
        const next = await loadSubRecipeCosts();
        if (active) setSubRecipeCosts(next);
      } catch {
        if (active) setSubRecipeCosts({});
      }
    })();
    return () => {
      active = false;
    };
  }, [subFicheKey, fiche.id]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const next = await loadPriceIndex(fiche.ingredients);
        if (active) setPriceIndex(next);
      } catch {
        if (active) setPriceIndex({ byProductId: {}, bySupplierKey: {} });
      }
    })();
    return () => {
      active = false;
    };
  }, [fiche.ingredients]);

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
      setDbStatus(t(lang, "status.syncPricesError"));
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
      setDbStatus(t(lang, "status.suppliersLoadError"));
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
      setAllProductsQuery("");
      setView("products");
      setDbStatus("");
    } catch {
      setDbStatus(t(lang, "status.productsLoadError"));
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
        setSupplierProductEdits(
          Object.fromEntries(
            items.map((p) => [
              p.id,
            {
              name: p.name,
              supplierCode: p.supplierCode ?? "",
              sourcePrice: p.sourcePrice == null ? "" : String(p.sourcePrice),
              sourceUnit: p.sourceUnit ?? "",
              unitPrice: p.unitPrice == null ? "" : String(p.unitPrice),
              unit: p.unit ?? "",
            },
            ])
          )
        );
        setNewProductName("");
        setNewProductCode("");
        setNewProductSourcePrice("");
        setNewProductSourceUnit("");
        setNewProductPrice("");
        setNewProductUnit("");
        setSupplierProductQuery("");
        setView("supplierDetail");
      } catch {
        setDbStatus(t(lang, "status.supplierListLoadError"));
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
      setDbStatus(t(lang, "status.supplierSaveError"));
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
      setDbStatus(t(lang, "status.mergeError"));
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
      setDbStatus(t(lang, "status.supplierDeleteError"));
    } finally {
      setDbBusy(false);
    }
  }

  async function onAddSupplierProduct() {
    if (!selectedSupplier) return;
    const name = newProductName.trim();
    if (!name) return;
    const supplierCode = newProductCode.trim() || null;
    const sourcePrice = newProductSourcePrice === "" ? null : Number(newProductSourcePrice);
    const sourceUnit = newProductSourceUnit || null;
    const unitPrice = newProductPrice === "" ? null : Number(newProductPrice);
    const unit = newProductUnit || null;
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
      setSupplierProductEdits((prev) => ({
        ...prev,
        [created.id]: {
          name: created.name,
          supplierCode: created.supplierCode ?? "",
          sourcePrice: created.sourcePrice == null ? "" : String(created.sourcePrice),
          sourceUnit: created.sourceUnit ?? "",
          unitPrice: created.unitPrice == null ? "" : String(created.unitPrice),
          unit: created.unit ?? "",
        },
      }));
      setNewProductName("");
      setNewProductCode("");
      setNewProductSourcePrice("");
      setNewProductSourceUnit("");
      setNewProductPrice("");
      setNewProductUnit("");
    } catch {
      setDbStatus(t(lang, "status.productSaveError"));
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
      setSupplierProductEdits((prev) => ({
        ...prev,
        [productId]: {
          name: prev[productId]?.name ?? updated.name,
          supplierCode: updated.supplierCode ?? "",
          sourcePrice: updated.sourcePrice == null ? "" : String(updated.sourcePrice),
          sourceUnit: updated.sourceUnit ?? "",
          unitPrice: updated.unitPrice == null ? "" : String(updated.unitPrice),
          unit: updated.unit ?? "",
        },
      }));
      await rebuildPriceIndex(fiche.ingredients);
      setDbStatus(t(lang, "status.productPriceUpdated"));
    } catch {
      setDbStatus(t(lang, "status.productUpdateError"));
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
      setDbStatus(t(lang, "status.productDeleteError"));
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
      setDbStatus(message || t(lang, "status.supplierRenameError"));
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
      setSupplierProductEdits((prev) => ({
        ...prev,
        [productId]: {
          name: updated.name,
          supplierCode: updated.supplierCode ?? "",
          sourcePrice: updated.sourcePrice == null ? "" : String(updated.sourcePrice),
          sourceUnit: updated.sourceUnit ?? "",
          unitPrice: updated.unitPrice == null ? "" : String(updated.unitPrice),
          unit: updated.unit ?? "",
        },
      }));
      await rebuildPriceIndex(fiche.ingredients);
      setDbStatus(t(lang, "status.productRenamed"));
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setDbStatus(message || t(lang, "status.productRenameError"));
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

  const filteredLibrary = useMemo(() => {
    const titleQuery = libraryQuery.trim().toLowerCase();
    const categoryQuery = libraryCategoryQuery.trim().toLowerCase();
    if (!titleQuery && !categoryQuery) return library;
    return library.filter((item) => {
      const titleMatch = !titleQuery || item.title?.toLowerCase().includes(titleQuery);
      const categoryMatch = !categoryQuery || item.category?.toLowerCase().includes(categoryQuery);
      return titleMatch && categoryMatch;
    });
  }, [library, libraryQuery, libraryCategoryQuery]);

  const orderedLibrary = useMemo(() => {
    const items = [...filteredLibrary];
    if (librarySort === "alphabetical") {
      items.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
      return items;
    }
    if (librarySort === "publication") {
      items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return items;
    }
    items.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return items;
  }, [filteredLibrary, librarySort]);

  const libraryTitleOptions = useMemo(() => {
    const titles = new Set<string>();
    for (const item of library) {
      const title = item.title?.trim();
      if (title) titles.add(title);
    }
    return Array.from(titles).sort((a, b) => a.localeCompare(b));
  }, [library]);

  const libraryCategoryOptions = useMemo(() => {
    const categories = new Set<string>();
    for (const item of library) {
      const category = item.category?.trim();
      if (category) categories.add(category);
    }
    return Array.from(categories).sort((a, b) => a.localeCompare(b));
  }, [library]);

  const filteredSuppliers = useMemo(() => {
    const q = supplierQuery.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) => s.name.toLowerCase().includes(q));
  }, [suppliers, supplierQuery]);

  const supplierNameOptions = useMemo(() => {
    const names = new Set<string>();
    for (const supplier of suppliers) {
      const name = supplier.name?.trim();
      if (name) names.add(name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [suppliers]);

  const filteredSupplierProducts = useMemo(() => {
    const q = supplierProductQuery.trim().toLowerCase();
    if (!q) return supplierProducts;
    return supplierProducts.filter((p) => p.name.toLowerCase().includes(q));
  }, [supplierProducts, supplierProductQuery]);

  const filteredAllProducts = useMemo(() => {
    const q = allProductsQuery.trim().toLowerCase();
    if (!q) return allProducts;
    return allProducts.filter(
      (p) => p.name.toLowerCase().includes(q) || p.supplierName.toLowerCase().includes(q)
    );
  }, [allProducts, allProductsQuery]);

  const formatUnitPrice = (value: number | null, unit: string | null) => {
    if (value == null) return "-";
    return unit ? `${value} ${unit}` : String(value);
  };
  const locale = localeByLang[lang];
  const langFlag: Record<Lang, string> = { it: "IT", fr: "FR", en: "EN" };

  const ficheHasContent = (data: FicheTechnique) => {
    if (data.title.trim() || data.category?.trim() || data.notes?.trim()) return true;
    if (data.ingredients.some((ing) => ing.name.trim() || ing.qty.trim() || ing.note?.trim())) return true;
    if (data.steps.some((step) => step.trim())) return true;
    if (data.haccpProfiles?.some((p) => p.process || p.packaging || p.notes || p.shelfLifeValue || p.tempMaxC || p.tempMinC))
      return true;
    if (data.storageProfiles?.some((p) => p.mode || p.notes || p.shelfLifeValue || p.tempMinC || p.tempMaxC)) return true;
    if (
      data.labelHints &&
      (data.labelHints.labelType ||
        data.labelHints.displayName ||
        data.labelHints.legalName ||
        data.labelHints.allergenDisplayMode ||
        data.labelHints.allergenManualText ||
        data.labelHints.productionLabel ||
        data.labelHints.dlcLabel ||
        data.labelHints.defaultStorageProfileId ||
        data.labelHints.qrTarget ||
        data.labelHints.templateHint)
    )
      return true;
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
      await saveFicheToDb(fiche);
      lastDbSnapshotRef.current = snapshot;
      return true;
    } catch {
      setDbStatus(t(lang, "status.autoSaveError"));
      return false;
    }
  };
  if (authState !== "authenticated") {
    return (
      <AuthPortal
        lang={lang}
        checking={authState === "checking"}
        initialError={authError}
        registrationEnabled={apiAuthOptions.registrationEnabled}
        legacyLoginEnabled={apiAuthOptions.legacyLoginEnabled}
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
                <option value="fr">Francais</option>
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
            onClick={() => {
              setFiche(newFiche());
              setEditorNavContext(null);
              setView("editor");
              setDbStatus("");
            }}
          >
            {t(lang, "app.newFiche")}
          </button>

          <button
            data-tour="library"
            className={`btn btn-outline nav-btn ${view === "library" ? "nav-btn--active" : ""}`}
            onClick={onOpenLibrary}
            disabled={dbBusy}
          >
            {t(lang, "app.library")}
          </button>

          <button
            data-tour="suppliers"
            className={`btn btn-outline nav-btn ${view === "suppliers" || view === "supplierDetail" ? "nav-btn--active" : ""}`}
            onClick={onOpenSuppliers}
            disabled={dbBusy}
          >
            {t(lang, "app.suppliers")}
          </button>

          <button
            className={`btn btn-outline nav-btn ${view === "products" ? "nav-btn--active" : ""}`}
            onClick={onOpenProducts}
            disabled={dbBusy}
          >
            {t(lang, "app.products")}
          </button>

          {tenantSettings?.canManage ? (
            <button
              className={`btn btn-outline nav-btn ${view === "settings" ? "nav-btn--active" : ""}`}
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

              <button data-tour="export-fiche" className="btn btn-outline btn-fiche" onClick={onExportPdfOneClick}>
                {t(lang, "app.exportPdf")}
              </button>

              <button
                className="btn btn-outline btn-fiche"
                onClick={() => {
                  downloadJson(fiche, `${fileNameBase}.json`);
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

        {view !== "editor" && view !== "settings" ? (
          <div className="toolbar-hint">
            {t(lang, "app.mode")}:{" "}
            <span className="mode-pill">
              {view === "library"
                ? t(lang, "app.mode.library")
                : view === "suppliers"
                  ? t(lang, "app.mode.suppliers")
                  : view === "products"
                    ? t(lang, "app.mode.products")
                    : t(lang, "app.mode.supplierDetail")}
            </span>
          </div>
        ) : null}

        {dbStatus ? <div className="toolbar-hint">{dbStatus}</div> : null}
      </header>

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
              />
            </section>

            <section className="preview">
              <div ref={previewRef} className="preview-inner">
                <FichePreview
                  fiche={fiche}
                  lang={lang}
                  getPriceForIngredient={getPriceForIngredient}
                  onFoodCostComplete={onFoodCostComplete}
                />
              </div>
            </section>
          </>
        ) : view === "library" ? (
          <section className="library">
            <div className="library-header">
              <div>
                <h2 className="section-title">
                  {t(lang, libraryArchived ? "app.sectionArchivesTitle" : "app.sectionLibraryTitle")}
                </h2>
                <p className="muted">{t(lang, libraryArchived ? "app.sectionArchivesDesc" : "app.sectionLibraryDesc")}</p>
              </div>
              <div className="library-actions">
                <input
                  className="input"
                  placeholder={t(lang, "app.searchTitle")}
                  list="library-titles"
                  value={libraryQuery}
                  ref={librarySearchRef}
                  onChange={(e) => setLibraryQuery(e.target.value)}
                />
                <datalist id="library-titles">
                  {libraryTitleOptions.map((title) => (
                    <option key={title} value={title} />
                  ))}
                </datalist>
                <input
                  className="input"
                  placeholder={t(lang, "app.searchCategory")}
                  list="library-categories"
                  value={libraryCategoryQuery}
                  onChange={(e) => setLibraryCategoryQuery(e.target.value)}
                />
                <select
                  className="input"
                  value={librarySort}
                  onChange={(e) => setLibrarySort(e.target.value as LibrarySort)}
                >
                  <option value="updated">{t(lang, "app.sort.updated")}</option>
                  <option value="alphabetical">{t(lang, "app.sort.alphabetical")}</option>
                  <option value="publication">{t(lang, "app.sort.publication")}</option>
                </select>
                <datalist id="library-categories">
                  {libraryCategoryOptions.map((category) => (
                    <option key={category} value={category} />
                  ))}
                </datalist>
                <button
                  className={`btn btn-outline ${libraryArchived ? "compact-toggle--active" : ""}`}
                  onClick={onToggleLibraryArchives}
                  disabled={dbBusy}
                  aria-pressed={libraryArchived}
                >
                  {t(lang, libraryArchived ? "app.showActive" : "app.showArchives")}
                </button>
                <button className="btn btn-outline" onClick={onExportAllFiches} disabled={dbBusy}>
                  {t(lang, "app.exportAllJson")}
                </button>
                <button className="btn btn-outline" onClick={onExportAllFichesPdfZip} disabled={dbBusy}>
                  {t(lang, "app.exportAllPdfZip")}
                </button>
                <button
                  className="btn btn-outline"
                  onClick={async () => {
                    await syncFicheFromSuppliers();
                    setView("editor");
                  }}
                  disabled={importBusy}
                >
                  {t(lang, "app.backToEditor")}
                </button>
              </div>
            </div>

            <div className="library-list library-list--index">
              {orderedLibrary.length === 0 ? (
                <div className="library-empty">
                  {t(lang, libraryArchived ? "app.noArchives" : "app.noFiches")}
                </div>
              ) : (
                orderedLibrary.map((item, idx) => (
                  <div key={item.id} className="library-index-row">
                    <button
                      className="library-index-title"
                      onClick={() => onSelectFromLibraryOrdered(item, orderedLibrary, idx)}
                      disabled={dbBusy}
                    >
                      <div className="library-title">{item.title || t(lang, "app.untitled")}</div>
                      <div className="library-meta">
                        {item.category?.trim() ? `${item.category} | ` : ""}
                        {t(lang, "app.updatedAt", { value: new Date(item.updatedAt).toLocaleString(locale) })}
                      </div>
                    </button>
                    <button
                      className="btn btn-ghost btn-compact library-archive"
                      onClick={() => onArchiveFromLibrary(item, !libraryArchived)}
                      disabled={dbBusy}
                      title={t(lang, libraryArchived ? "app.restoreHint" : "app.archiveHint")}
                    >
                      {t(lang, libraryArchived ? "app.restore" : "app.archive")}
                    </button>
                    <button
                      className="icon-button icon-button--ghost library-delete"
                      onClick={() => onDeleteFromLibrary(item)}
                      disabled={dbBusy}
                      aria-label={t(lang, "app.deleteFicheAria")}
                      data-tooltip={t(lang, "app.delete")}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                        <path
                          d="M9 3h6l1 2h4v2H4V5h4l1-2zm1 6h2v9h-2V9zm4 0h2v9h-2V9zM6 7h12l-1 14H7L6 7z"
                          fill="currentColor"
                        />
                      </svg>
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        ) : view === "suppliers" ? (
          <section className="library">
            <div className="library-header">
              <div>
                <h2 className="section-title">{t(lang, "app.sectionSuppliersTitle")}</h2>
                <p className="muted">{t(lang, "app.sectionSuppliersDesc")}</p>
              </div>
              <div className="library-actions">
                <input
                  className="input"
                  placeholder={t(lang, "app.searchSupplier")}
                  list="supplier-names"
                  value={supplierQuery}
                  ref={supplierSearchRef}
                  onChange={(e) => setSupplierQuery(e.target.value)}
                />
                <datalist id="supplier-names">
                  {supplierNameOptions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
                <label className="btn btn-outline file-button">
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    multiple
                    disabled={dbBusy || importBusy}
                    onChange={(e) => onImportSupplierCsv(e.target.files)}
                  />
                  {t(lang, "app.importCsv")}
                </label>
                <a
                  className="btn btn-ghost"
                  href="/modeles/modele-tarif-fournisseur.csv"
                  download
                  title={t(lang, "app.csvTemplateHint")}
                >
                  {t(lang, "app.csvTemplate")}
                </a>
                <GuideLink lang={lang} section="csv" className="toolbar-guide-link" />
                <button
                  className="btn btn-outline"
                  onClick={async () => {
                    await syncFicheFromSuppliers();
                    setView("editor");
                  }}
                >
                  {t(lang, "app.backToEditor")}
                </button>
              </div>
            </div>

            {importStatus ? <div className="toolbar-hint">{importStatus}</div> : null}

            <PriceChangesPanel lang={lang} />

            <div className="supplier-add supplier-add--simple">
              <input
                className="input"
                placeholder={t(lang, "app.newSupplierPlaceholder")}
                value={newSupplierName}
                onChange={(e) => setNewSupplierName(e.target.value)}
              />
              <button className="btn btn-primary" onClick={onAddSupplier} disabled={dbBusy}>
                {t(lang, "app.addSupplier")}
              </button>
            </div>

            <div className="library-list">
              {filteredSuppliers.length === 0 ? (
                <div className="library-empty">{t(lang, "app.noSuppliers")}</div>
              ) : (
                filteredSuppliers.map((supplier) => (
                  <div key={supplier.id} className="library-card library-card--row">
                    <button
                      className="library-card-content"
                      onClick={() => onOpenSupplierDetail(supplier)}
                      disabled={dbBusy}
                    >
                      <div className="library-title">{supplier.name}</div>
                      <div className="library-meta">
                        {t(lang, "app.updatedAt", { value: new Date(supplier.updatedAt).toLocaleString(locale) })}
                      </div>
                    </button>
                    {tenantSettings?.canManage && suppliers.length > 1 ? (
                      <button
                        className="btn btn-ghost"
                        onClick={() => setMergeRequest({ kind: "supplier", source: { id: supplier.id, name: supplier.name } })}
                        disabled={dbBusy}
                      >
                        {t(lang, "app.merge")}
                      </button>
                    ) : null}
                    <button
                      className="btn btn-ghost"
                      onClick={() => onDeleteSupplier(supplier)}
                      disabled={dbBusy}
                    >
                      {t(lang, "app.delete")}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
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
          <section className="library">
            <div className="library-header">
              <div>
                <h2 className="section-title">{t(lang, "app.sectionProductsTitle")}</h2>
                <p className="muted">{t(lang, "app.sectionProductsDesc")}</p>
              </div>
              <div className="library-actions">
                <input
                  className="input"
                  placeholder={t(lang, "app.searchProductOrSupplier")}
                  value={allProductsQuery}
                  ref={productsSearchRef}
                  onChange={(e) => setAllProductsQuery(e.target.value)}
                />
                <button className="btn btn-outline" onClick={() => setView("editor")}>
                  {t(lang, "app.backToEditor")}
                </button>
              </div>
            </div>

            <div className="library-list library-list--index">
              {filteredAllProducts.length > 0 ? (
                <div className="product-index-row product-index-row--header">
                  <div className="product-index-name">{t(lang, "app.productHeaderName")}</div>
                  <div className="product-index-supplier">{t(lang, "app.productHeaderSupplier")}</div>
                  <div className="product-index-price">{t(lang, "app.productHeaderPrice")}</div>
                  <div className="product-index-updated">{t(lang, "app.productHeaderUpdated")}</div>
                </div>
              ) : null}
              {filteredAllProducts.length === 0 ? (
                <div className="library-empty">{t(lang, "app.noProducts")}</div>
              ) : (
                filteredAllProducts.map((product) => (
                  <div key={product.id} className="product-index-row">
                    <div className="product-index-name">{product.name}</div>
                    <div className="product-index-supplier">{product.supplierName}</div>
                    <div className="product-index-price">
                      {formatUnitPrice(product.unitPrice, product.unit)}
                    </div>
                    <div className="product-index-updated">
                      {new Date(product.updatedAt).toLocaleDateString(locale)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        ) : (
          <section className="library">
            <div className="library-header">
              <div>
                <h2 className="section-title">{t(lang, "app.sectionSupplierDetailTitle")}</h2>
                <div className="supplier-title-row">
                  <input
                    className="input"
                    value={supplierNameEdit}
                    onChange={(e) => setSupplierNameEdit(e.target.value)}
                    onBlur={() => onRenameSupplier(supplierNameEdit)}
                    placeholder={t(lang, "app.supplierNamePlaceholder")}
                    disabled={dbBusy}
                  />
                  <button
                    className="btn btn-outline"
                    onClick={() => onRenameSupplier(supplierNameEdit)}
                    disabled={dbBusy}
                  >
                    {t(lang, "app.saveName")}
                  </button>
                </div>
              </div>
              <div className="library-actions">
                <input
                  className="input"
                  placeholder={t(lang, "app.searchProduct")}
                  value={supplierProductQuery}
                  ref={supplierProductsSearchRef}
                  onChange={(e) => setSupplierProductQuery(e.target.value)}
                />
                <button className="btn btn-outline" onClick={onExportSupplierOrderPdf} disabled={dbBusy}>
                  {t(lang, "app.exportSupplierOrderPdf")}
                </button>
                <button className="btn btn-outline" onClick={() => setView("suppliers")}>
                  {t(lang, "app.backToSuppliers")}
                </button>
              </div>
            </div>

            <div className="supplier-add">
              <input
                className="input"
                placeholder={t(lang, "app.supplierCodePlaceholder")}
                value={newProductCode}
                onChange={(e) => setNewProductCode(e.target.value)}
              />
              <input
                className="input"
                placeholder={t(lang, "app.productPlaceholder")}
                value={newProductName}
                onChange={(e) => setNewProductName(e.target.value)}
              />
              <input
                className="input input-price"
                type="number"
                min={0}
                step="0.01"
                placeholder={t(lang, "app.originalPricePlaceholder")}
                value={newProductSourcePrice}
                onChange={(e) => setNewProductSourcePrice(e.target.value)}
              />
              <select
                className="input input-unit"
                value={newProductSourceUnit}
                onChange={(e) => setNewProductSourceUnit(e.target.value)}
              >
                <option value="">{t(lang, "app.originalUnitLabel")}</option>
                <option value="kg">EUR/kg</option>
                <option value="g">EUR/g</option>
                <option value="l">EUR/l</option>
                <option value="ml">EUR/ml</option>
                <option value="cl">EUR/cl</option>
                <option value="pc">EUR/pz</option>
              </select>
              <input
                className="input input-price"
                type="number"
                min={0}
                step="0.01"
                placeholder={t(lang, "app.unitPricePlaceholder")}
                value={newProductPrice}
                onChange={(e) => setNewProductPrice(e.target.value)}
              />
              <select
                className="input input-unit"
                value={newProductUnit}
                onChange={(e) => setNewProductUnit(e.target.value)}
              >
                <option value="">{t(lang, "app.unitLabel")}</option>
                <option value="kg">EUR/kg</option>
                <option value="g">EUR/g</option>
                <option value="l">EUR/l</option>
                <option value="ml">EUR/ml</option>
                <option value="cl">EUR/cl</option>
                <option value="pc">EUR/pz</option>
              </select>
              <button className="btn btn-primary supplier-add-btn" onClick={onAddSupplierProduct} disabled={dbBusy}>
                {t(lang, "app.addProduct")}
              </button>
            </div>
            <p className="field-help">
              {t(lang, "help.prices")} <GuideLink lang={lang} section="fournisseurs" />
            </p>

            {(() => {
              const missingCodes = supplierProducts.filter((product) => !product.supplierCode?.trim()).length;
              return missingCodes > 0 ? (
                <div className="toolbar-hint missing-codes-hint">
                  {t(lang, "app.missingSupplierCodes", { count: missingCodes })}
                </div>
              ) : null;
            })()}

            <div className="library-list supplier-products-list">
              {filteredSupplierProducts.length === 0 ? (
                <div className="library-empty">{t(lang, "app.noSupplierProducts")}</div>
              ) : (
                filteredSupplierProducts.map((product) => (
                  <div key={product.id} className="library-card supplier-product">
                    <input
                        className={`input ${product.supplierCode?.trim() ? "" : "input-missing-code"}`}
                        value={supplierProductEdits[product.id]?.supplierCode ?? ""}
                        onChange={(e) =>
                          setSupplierProductEdits((prev) => ({
                            ...prev,
                            [product.id]: {
                              name: prev[product.id]?.name ?? product.name,
                              supplierCode: e.target.value,
                              sourcePrice: prev[product.id]?.sourcePrice ?? "",
                              sourceUnit: prev[product.id]?.sourceUnit ?? "",
                              unitPrice: prev[product.id]?.unitPrice ?? "",
                              unit: prev[product.id]?.unit ?? "",
                            },
                          }))
                        }
                        onBlur={() => {
                          const edit = supplierProductEdits[product.id];
                          const supplierCode = edit?.supplierCode?.trim() ? edit.supplierCode.trim() : null;
                          const sourcePrice = edit?.sourcePrice === "" ? null : Number(edit?.sourcePrice);
                          const sourceUnit = edit?.sourceUnit ? edit.sourceUnit : null;
                          const price = edit?.unitPrice === "" ? null : Number(edit?.unitPrice);
                          const unit = edit?.unit ? edit.unit : null;
                          onUpdateSupplierProduct(product.id, supplierCode, sourcePrice, sourceUnit, price, unit);
                        }}
                        placeholder={t(lang, "app.supplierCodePlaceholder")}
                      />
                    <div className="supplier-product-row">
                      <input
                        className="input supplier-product-name-input"
                        value={supplierProductEdits[product.id]?.name ?? product.name}
                        onChange={(e) =>
                          setSupplierProductEdits((prev) => ({
                            ...prev,
                            [product.id]: {
                              name: e.target.value,
                              supplierCode: prev[product.id]?.supplierCode ?? "",
                              sourcePrice: prev[product.id]?.sourcePrice ?? "",
                              sourceUnit: prev[product.id]?.sourceUnit ?? "",
                              unitPrice: prev[product.id]?.unitPrice ?? "",
                              unit: prev[product.id]?.unit ?? "",
                            },
                          }))
                        }
                        disabled={dbBusy}
                      />
                      <input
                        className="input input-price"
                        type="number"
                        min={0}
                        step="0.01"
                        value={supplierProductEdits[product.id]?.sourcePrice ?? ""}
                        onChange={(e) =>
                          setSupplierProductEdits((prev) => ({
                            ...prev,
                            [product.id]: {
                              name: prev[product.id]?.name ?? product.name,
                              supplierCode: prev[product.id]?.supplierCode ?? "",
                              sourcePrice: e.target.value,
                              sourceUnit: prev[product.id]?.sourceUnit ?? "",
                              unitPrice: prev[product.id]?.unitPrice ?? "",
                              unit: prev[product.id]?.unit ?? "",
                            },
                          }))
                        }
                        onBlur={() => {
                          const edit = supplierProductEdits[product.id];
                          const supplierCode = edit?.supplierCode?.trim() ? edit.supplierCode.trim() : null;
                          const sourcePrice = edit?.sourcePrice === "" ? null : Number(edit?.sourcePrice);
                          const sourceUnit = edit?.sourceUnit ? edit.sourceUnit : null;
                          const price = edit?.unitPrice === "" ? null : Number(edit?.unitPrice);
                          const unit = edit?.unit ? edit.unit : null;
                          onUpdateSupplierProduct(product.id, supplierCode, sourcePrice, sourceUnit, price, unit);
                        }}
                        placeholder={t(lang, "app.originalPricePlaceholder")}
                      />
                      <select
                        className="input input-unit"
                        value={supplierProductEdits[product.id]?.sourceUnit ?? ""}
                        onChange={(e) =>
                          setSupplierProductEdits((prev) => ({
                            ...prev,
                            [product.id]: {
                              name: prev[product.id]?.name ?? product.name,
                              supplierCode: prev[product.id]?.supplierCode ?? "",
                              sourcePrice: prev[product.id]?.sourcePrice ?? "",
                              sourceUnit: e.target.value,
                              unitPrice: prev[product.id]?.unitPrice ?? "",
                              unit: prev[product.id]?.unit ?? "",
                            },
                          }))
                        }
                        onBlur={() => {
                          const edit = supplierProductEdits[product.id];
                          const supplierCode = edit?.supplierCode?.trim() ? edit.supplierCode.trim() : null;
                          const sourcePrice = edit?.sourcePrice === "" ? null : Number(edit?.sourcePrice);
                          const sourceUnit = edit?.sourceUnit ? edit.sourceUnit : null;
                          const price = edit?.unitPrice === "" ? null : Number(edit?.unitPrice);
                          const unit = edit?.unit ? edit.unit : null;
                          onUpdateSupplierProduct(product.id, supplierCode, sourcePrice, sourceUnit, price, unit);
                        }}
                      >
                        <option value="">{t(lang, "app.originalUnitLabel")}</option>
                        <option value="kg">EUR/kg</option>
                        <option value="g">EUR/g</option>
                        <option value="l">EUR/l</option>
                        <option value="ml">EUR/ml</option>
                        <option value="cl">EUR/cl</option>
                        <option value="pc">EUR/pz</option>
                      </select>
                      <input
                        className="input input-price"
                        type="number"
                        min={0}
                        step="0.01"
                        value={supplierProductEdits[product.id]?.unitPrice ?? ""}
                        onChange={(e) =>
                          setSupplierProductEdits((prev) => ({
                            ...prev,
                            [product.id]: {
                              name: prev[product.id]?.name ?? product.name,
                              supplierCode: prev[product.id]?.supplierCode ?? "",
                              sourcePrice: prev[product.id]?.sourcePrice ?? "",
                              sourceUnit: prev[product.id]?.sourceUnit ?? "",
                              unitPrice: e.target.value,
                              unit: prev[product.id]?.unit ?? "",
                            },
                          }))
                        }
                        onBlur={() => {
                          const edit = supplierProductEdits[product.id];
                          const supplierCode = edit?.supplierCode?.trim() ? edit.supplierCode.trim() : null;
                          const sourcePrice = edit?.sourcePrice === "" ? null : Number(edit?.sourcePrice);
                          const sourceUnit = edit?.sourceUnit ? edit.sourceUnit : null;
                          const price = edit?.unitPrice === "" ? null : Number(edit?.unitPrice);
                          const unit = edit?.unit ? edit.unit : null;
                          onUpdateSupplierProduct(product.id, supplierCode, sourcePrice, sourceUnit, price, unit);
                        }}
                        placeholder={t(lang, "app.pricePlaceholder")}
                      />
                      <select
                        className="input input-unit"
                        value={supplierProductEdits[product.id]?.unit ?? ""}
                        onChange={(e) =>
                          setSupplierProductEdits((prev) => ({
                            ...prev,
                            [product.id]: {
                              name: prev[product.id]?.name ?? product.name,
                              supplierCode: prev[product.id]?.supplierCode ?? "",
                              sourcePrice: prev[product.id]?.sourcePrice ?? "",
                              sourceUnit: prev[product.id]?.sourceUnit ?? "",
                              unitPrice: prev[product.id]?.unitPrice ?? "",
                              unit: e.target.value,
                            },
                          }))
                        }
                        onBlur={() => {
                          const edit = supplierProductEdits[product.id];
                          const supplierCode = edit?.supplierCode?.trim() ? edit.supplierCode.trim() : null;
                          const sourcePrice = edit?.sourcePrice === "" ? null : Number(edit?.sourcePrice);
                          const sourceUnit = edit?.sourceUnit ? edit.sourceUnit : null;
                          const price = edit?.unitPrice === "" ? null : Number(edit?.unitPrice);
                          const unit = edit?.unit ? edit.unit : null;
                          onUpdateSupplierProduct(product.id, supplierCode, sourcePrice, sourceUnit, price, unit);
                        }}
                      >
                        <option value="">{t(lang, "app.unitLabel")}</option>
                        <option value="kg">EUR/kg</option>
                        <option value="g">EUR/g</option>
                        <option value="l">EUR/l</option>
                        <option value="ml">EUR/ml</option>
                        <option value="cl">EUR/cl</option>
                        <option value="pc">EUR/pz</option>
                      </select>
                      <button
                        className="btn btn-outline"
                        onClick={() => onSaveSupplierProduct(product)}
                        disabled={dbBusy}
                      >
                        {t(lang, "app.save")}
                      </button>
                      <button
                        className="btn btn-ghost"
                        type="button"
                        aria-expanded={Boolean(openPriceHistory[product.id])}
                        onClick={() =>
                          setOpenPriceHistory((prev) => ({ ...prev, [product.id]: !prev[product.id] }))
                        }
                      >
                        {t(lang, openPriceHistory[product.id] ? "priceHistory.hide" : "priceHistory.show")}
                      </button>
                      {tenantSettings?.canManage && supplierProducts.length > 1 ? (
                        <button
                          className="btn btn-ghost"
                          onClick={() => setMergeRequest({ kind: "product", source: { id: product.id, name: product.name } })}
                          disabled={dbBusy}
                        >
                          {t(lang, "app.merge")}
                        </button>
                      ) : null}
                      <button
                        className="btn btn-ghost"
                        onClick={() => onDeleteSupplierProduct(product.id)}
                        disabled={dbBusy}
                      >
                        {t(lang, "app.delete")}
                      </button>
                    </div>
                    {openPriceHistory[product.id] ? (
                      <div className="supplier-product-history">
                        <PriceHistory
                          lang={lang}
                          supplierId={product.supplierId}
                          productId={product.id}
                          refreshKey={product.updatedAt}
                        />
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>

          </section>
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
          onShowEditor={showEditorForTour}
        />
      ) : null}
    </div>
  );
}
