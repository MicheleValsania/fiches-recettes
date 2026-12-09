// Modèles de catégories proposés au premier accès (fenêtre « Organiser vos fiches »).
// Chaque modèle a des bases (préparations) et une carte. Les noms sont créés dans la langue
// choisie ; ensuite ce sont des données de l'établissement, modifiables dans Paramètres.

const t = (fr, it, en) => ({ fr, it, en });

export const CATEGORY_TEMPLATES = [
  {
    id: "restaurant",
    name: t("Restaurant", "Ristorante", "Restaurant"),
    description: t("Cuisine traditionnelle ou bistronomique", "Cucina tradizionale o bistronomica", "Traditional or bistro cooking"),
    bases: [t("Fond & jus", "Fondo & jus", "Stock & jus"), t("Sauce", "Salsa", "Sauce"), t("Pâte", "Impasto", "Dough"), t("Base pâtissière", "Base di pasticceria", "Pastry base")],
    carte: [
      t("Entrée", "Antipasto", "Starter"),
      t("Plat viande", "Secondo di carne", "Meat main"),
      t("Plat poisson", "Secondo di pesce", "Fish main"),
      t("Plat végétarien", "Piatto vegetariano", "Vegetarian main"),
      t("Accompagnement", "Contorno", "Side"),
      t("Fromage", "Formaggi", "Cheese"),
      t("Dessert", "Dessert", "Dessert"),
    ],
  },
  {
    id: "pizzeria",
    name: t("Pizzeria", "Pizzeria", "Pizzeria"),
    description: t("Pizzas, antipasti et pâtes", "Pizze, antipasti e primi", "Pizzas, antipasti and pasta"),
    bases: [t("Pâte à pizza", "Impasto pizza", "Pizza dough"), t("Sauce", "Salsa", "Sauce"), t("Garniture préparée", "Farcitura pronta", "Prepared topping")],
    carte: [
      t("Antipasti", "Antipasti", "Antipasti"),
      t("Pizza rouge", "Pizza rossa", "Red pizza"),
      t("Pizza blanche", "Pizza bianca", "White pizza"),
      t("Calzone & focaccia", "Calzone & focaccia", "Calzone & focaccia"),
      t("Pâtes", "Primi", "Pasta"),
      t("Salade", "Insalata", "Salad"),
      t("Dessert", "Dessert", "Dessert"),
    ],
  },
  {
    id: "creperie",
    name: t("Crêperie", "Creperia", "Crêperie"),
    description: t("Galettes et crêpes", "Galette e crêpe", "Galettes and crêpes"),
    bases: [t("Pâte à galette", "Impasto galette", "Galette batter"), t("Pâte à crêpe", "Impasto crêpe", "Crêpe batter"), t("Sauce & coulis", "Salse & coulis", "Sauces & coulis"), t("Garniture préparée", "Farcitura pronta", "Prepared filling")],
    carte: [
      t("Galette salée", "Galette salata", "Savoury galette"),
      t("Crêpe sucrée", "Crêpe dolce", "Sweet crêpe"),
      t("Salade", "Insalata", "Salad"),
      t("Glace & dessert", "Gelato & dessert", "Ice cream & dessert"),
      t("Boisson", "Bevanda", "Drink"),
    ],
  },
  {
    id: "snack",
    name: t("Snack & vente à emporter", "Snack & asporto", "Snack & takeaway"),
    description: t("Snack, food truck, traiteur", "Snack, food truck, gastronomia", "Snack bar, food truck, deli"),
    bases: [t("Sauce", "Salsa", "Sauce"), t("Préparation", "Preparazione", "Prep")],
    carte: [
      t("Sandwich", "Panino", "Sandwich"),
      t("Burger", "Burger", "Burger"),
      t("Wrap & tacos", "Wrap & tacos", "Wraps & tacos"),
      t("Salade & bowl", "Insalata & bowl", "Salad & bowl"),
      t("Assiette", "Piatto unico", "Plate"),
      t("Dessert", "Dessert", "Dessert"),
      t("Petit-déjeuner", "Colazione", "Breakfast"),
    ],
  },
  {
    id: "patisserie",
    name: t("Pâtisserie & boulangerie", "Pasticceria & panetteria", "Pastry & bakery"),
    description: t("Viennoiseries, pains, entremets", "Lievitati, pane, torte", "Viennoiserie, bread, entremets"),
    bases: [t("Pâte", "Impasto", "Dough"), t("Crème", "Crema", "Cream"), t("Insert & glaçage", "Inserto & glassa", "Insert & glaze")],
    carte: [
      t("Pain", "Pane", "Bread"),
      t("Viennoiserie", "Viennoiserie", "Viennoiserie"),
      t("Entremets", "Torta moderna", "Entremets"),
      t("Tarte", "Crostata", "Tart"),
      t("Petit gâteau", "Monoporzione", "Individual pastry"),
      t("Biscuit & confiserie", "Biscotti & confetteria", "Biscuits & confectionery"),
    ],
  },
  {
    id: "bar",
    name: t("Bar & café", "Bar & caffetteria", "Bar & café"),
    description: t("Boissons, cocktails, petite restauration", "Bevande, cocktail, piccola ristorazione", "Drinks, cocktails, light food"),
    bases: [t("Sirop & préparation", "Sciroppo & preparazione", "Syrup & prep")],
    carte: [
      t("Cocktail", "Cocktail", "Cocktail"),
      t("Boisson chaude", "Bevanda calda", "Hot drink"),
      t("Boisson sans alcool", "Analcolico", "Soft drink"),
      t("Planche & snacking", "Tagliere & snack", "Boards & snacks"),
      t("Dessert", "Dessert", "Dessert"),
    ],
  },
  {
    id: "custom",
    name: t("Personnalisé", "Personalizzato", "Custom"),
    description: t("Aucune catégorie : vous créez les vôtres", "Nessuna categoria: create le vostre", "No categories: create your own"),
    bases: [],
    carte: [],
  },
];

export const SHARED_SITE_NAME = t("Commun", "Comune", "Shared");

export function localizeTemplates(lang) {
  const pick = (value) => value[lang] ?? value.fr;
  return CATEGORY_TEMPLATES.map((template) => ({
    id: template.id,
    name: pick(template.name),
    description: pick(template.description),
    bases: template.bases.map(pick),
    carte: template.carte.map(pick),
  }));
}
