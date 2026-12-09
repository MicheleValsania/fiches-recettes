import crypto from "node:crypto";

import { recordPriceChange } from "./prices.js";

// Exemple chargé dans chaque nouvelle organisation : un fournisseur, quatre produits et une
// fiche qui les utilise, pour apprendre en modifiant plutôt que devant une page vide.
// Les prix sont indicatifs. Tout peut être modifié ou supprimé.

export const EXAMPLE_SUPPLIER = "Fournisseur exemple";

const PRODUCTS = [
  { key: "mascarpone", name: "Mascarpone – pot 500 g", code: "EX-001", sourcePrice: 3.2, sourceUnit: "pc", unitPrice: 6.4, unit: "kg" },
  { key: "creme", name: "Crème liquide 35 % – bidon 5 L", code: "EX-002", sourcePrice: 24.5, sourceUnit: "pc", unitPrice: 4.9, unit: "l" },
  { key: "oeufs", name: "Œufs plein air – plateau de 30", code: "EX-003", sourcePrice: 9.9, sourceUnit: "pc", unitPrice: 0.33, unit: "pc" },
  { key: "sucre", name: "Sucre semoule – sac 1 kg", code: "EX-004", sourcePrice: 1.3, sourceUnit: "pc", unitPrice: 1.3, unit: "kg" },
];

const INGREDIENTS = [
  { key: "mascarpone", displayName: "Mascarpone", qty: "250 g" },
  { key: "creme", displayName: "Crème liquide 35 %", qty: "200 ml" },
  { key: "oeufs", displayName: "Jaunes d'œufs", qty: "3 pc" },
  { key: "sucre", displayName: "Sucre semoule", qty: "60 g" },
];

export async function seedExample(client, tenantId) {
  const now = new Date().toISOString();
  const supplierId = crypto.randomUUID();
  await client.query(
    "INSERT INTO suppliers (id, tenant_id, name, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)",
    [supplierId, tenantId, EXAMPLE_SUPPLIER, now]
  );

  const productIds = {};
  for (const product of PRODUCTS) {
    const id = crypto.randomUUID();
    productIds[product.key] = id;
    await client.query(
      `INSERT INTO supplier_products (
         id, tenant_id, supplier_id, name, source_code, source_price, source_unit, unit_price, unit, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [id, tenantId, supplierId, product.name, product.code, product.sourcePrice, product.sourceUnit,
        product.unitPrice, product.unit, now]
    );
    await recordPriceChange(client, {
      tenantId,
      productId: id,
      previous: null,
      next: { unitPrice: product.unitPrice, unit: product.unit },
      source: "manual",
    });
  }

  const fiche = {
    id: crypto.randomUUID(),
    title: "Crème mascarpone (exemple)",
    // Sans catégorie : l'établissement choisit ses catégories au premier accès.
    category: "",
    portions: 6,
    allergens: ["Lait", "Œufs"],
    equipment: ["Batteur", "Poche à douille"],
    ingredients: INGREDIENTS.map((ingredient) => {
      const product = PRODUCTS.find((item) => item.key === ingredient.key);
      return {
        name: product.name,
        displayName: ingredient.displayName,
        qty: ingredient.qty,
        note: "",
        supplier: EXAMPLE_SUPPLIER,
        supplierId,
        supplierProductId: productIds[ingredient.key],
        supplierCode: product.code,
      };
    }),
    steps: [
      "Blanchir les jaunes avec le sucre.",
      "Ajouter le mascarpone et lisser.",
      "Monter la crème bien froide et l'incorporer délicatement.",
      "Réserver au froid (0–3 °C) avant utilisation.",
    ],
    haccpProfiles: [],
    storageProfiles: [],
    notes:
      "Fiche d'exemple : modifiez-la ou supprimez-la. Le prix de chaque produit vient du tarif " +
      "« Fournisseur exemple ». Essayez d'écrire « 0,2 kg » pour la crème : l'application signale " +
      "que la quantité (poids) ne correspond pas au prix, qui est au litre.",
    createdAt: now,
    updatedAt: now,
  };
  await client.query(
    "INSERT INTO fiches (id, tenant_id, title, data, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)",
    [fiche.id, tenantId, fiche.title, fiche, now]
  );
  return { supplierId, ficheId: fiche.id };
}
