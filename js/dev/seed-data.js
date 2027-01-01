// Sample records for Development and Staging.

// ═══════════════════════════════════════════════════════════════════
// DEVELOPMENT SEED DATA
// Realistic dummy items/sales/wishlist/finance records used only by the
// isolated Development database or an explicit Staging seed reset.
// ═══════════════════════════════════════════════════════════════════
export const DEV_SEED_STANDARD_ITEMS = [
  // Clothes
  {
    type: "Clothes",
    code: "CL-001",
    name: "Men's Polo Shirt - Blue",
    notes: "Blue cotton-blend polo shirt with short sleeves",
    buy: 450,
    sell: 800,
    qty: 22,
    brand: "Blue Ribbon",
  },
  {
    type: "Clothes",
    code: "CL-002",
    name: "Ladies Maxi Dress - Floral",
    notes: "Floral maxi dress with a flowing comfortable fit",
    buy: 700,
    sell: 1300,
    qty: 8,
  },
  {
    type: "Clothes",
    code: "CL-003",
    name: "Kids Hoodie - Grey",
    notes: "Soft grey hoodie designed for everyday kids wear",
    buy: 500,
    sell: 950,
    qty: 0,
  },
  {
    type: "Clothes",
    code: "CL-004",
    name: "Denim Jeans - Slim Fit",
    notes: "Slim-fit denim jeans with a classic waist",
    buy: 900,
    sell: 1600,
    qty: 15,
  },
  // Plastics
  {
    type: "Plastics",
    code: "PL-001",
    name: "20L Water Bucket",
    notes: "Heavy-duty plastic bucket with 20 litre capacity",
    buy: 250,
    sell: 400,
    qty: 40,
  },
  {
    type: "Plastics",
    code: "PL-002",
    name: "Plastic Chair - White",
    notes: "Durable white plastic chair for indoor or outdoor use",
    buy: 550,
    sell: 900,
    qty: 0,
  },
  {
    type: "Plastics",
    code: "PL-003",
    name: "Storage Basin - Large",
    notes: "Large multipurpose basin for washing and storage",
    buy: 300,
    sell: 550,
    qty: 1,
    minQty: 5,
  },
  {
    type: "Plastics",
    code: "PL-004",
    name: "Laundry Basket",
    notes: "Lightweight laundry basket with easy-grip handles",
    buy: 200,
    sell: 380,
    qty: 18,
  },
  // Gas
  {
    type: "Gas",
    code: "GA-001",
    name: "13kg Gas Cylinder Refill",
    notes: "13kg LPG cylinder refill for household cooking",
    buy: 2200,
    sell: 2850,
    qty: 6,
  },
  {
    type: "Gas",
    code: "GA-002",
    name: "6kg Gas Cylinder Refill",
    notes: "6kg LPG cylinder refill for compact cooking needs",
    buy: 1100,
    sell: 1500,
    qty: 9,
  },
  {
    type: "Gas",
    code: "GA-003",
    name: "Gas Regulator - Standard",
    notes: "Standard gas regulator compatible with common cylinders",
    buy: 600,
    sell: 1000,
    qty: 0,
  },
  {
    type: "Gas",
    code: "GA-004",
    name: "Gas Hose Pipe 2m",
    notes: "Two-metre gas hose pipe for secure cylinder connection",
    buy: 250,
    sell: 450,
    qty: 14,
  },
  // Electronics
  {
    type: "Electronics",
    code: "EL-001",
    name: "LED Bulb 9W",
    notes: "Energy-saving 9W LED bulb for bright home lighting",
    buy: 90,
    sell: 180,
    qty: 60,
  },
  {
    type: "Electronics",
    code: "EL-002",
    name: "Extension Cable 4-Way",
    notes: "Four-way extension cable for multiple electrical devices",
    buy: 350,
    sell: 650,
    qty: 10,
  },
  {
    type: "Electronics",
    code: "EL-003",
    name: "Phone Charger - Type C",
    notes: "USB-C fast charger; cable sold separately",
    buy: 300,
    sell: 600,
    qty: 1,
    brand: "Oraimo",
    minQty: 4,
  },
  {
    type: "Electronics",
    code: "EL-004",
    name: "Bluetooth Speaker - Mini",
    notes: "Compact Bluetooth speaker with portable wireless audio",
    buy: 900,
    sell: 1600,
    qty: 5,
  },
  // Food
  {
    type: "Food",
    code: "FD-001",
    name: "Maize Flour 2kg",
    notes: "Two-kilogram packet of finely milled maize flour",
    buy: 140,
    sell: 175,
    qty: 50,
  },
  {
    type: "Food",
    code: "FD-002",
    name: "Cooking Oil 1L",
    notes: "One-litre cooking oil for everyday meal preparation",
    buy: 260,
    sell: 320,
    qty: 30,
  },
  {
    type: "Food",
    code: "FD-003",
    name: "Sugar 1kg",
    notes: "One-kilogram packet of refined white sugar",
    buy: 130,
    sell: 160,
    qty: 0,
  },
  {
    type: "Food",
    code: "FD-004",
    name: "Rice 2kg - Pishori",
    notes: "Premium aromatic long-grain rice",
    buy: 280,
    sell: 350,
    qty: 25,
    minQty: 8,
    expiryDays: 21,
  },
  // Cosmetics
  {
    type: "Cosmetics",
    code: "CO-001",
    name: "Vaseline Petroleum Jelly 100ml",
    notes: "100ml petroleum jelly for dry skin moisturising",
    buy: 120,
    sell: 220,
    qty: 20,
  },
  {
    type: "Cosmetics",
    code: "CO-002",
    name: "Body Lotion 400ml",
    notes: "400ml nourishing body lotion for daily skin care",
    buy: 180,
    sell: 320,
    qty: 16,
    brand: "Nivea",
    expiryDays: -5,
  },
  {
    type: "Cosmetics",
    code: "CO-003",
    name: "Bar Soap - 800g",
    notes: "800g cleansing bar soap for household use",
    buy: 80,
    sell: 150,
    qty: 1,
  },
  {
    type: "Cosmetics",
    code: "CO-004",
    name: "Hair Relaxer Kit",
    notes: "Complete hair relaxer kit with application essentials",
    buy: 250,
    sell: 450,
    qty: 9,
  },
  // General
  {
    type: "General",
    code: "GE-001",
    name: "Padlock - Medium",
    notes: "Medium-duty padlock with a durable metal body",
    buy: 150,
    sell: 280,
    qty: 24,
  },
  {
    type: "General",
    code: "GE-002",
    name: "Umbrella - Black",
    notes: "Black compact umbrella for daily rain protection",
    buy: 300,
    sell: 550,
    qty: 11,
  },
  {
    type: "General",
    code: "GE-003",
    name: "Torch - Rechargeable",
    notes: "Rechargeable handheld torch with bright LED light",
    buy: 400,
    sell: 750,
    qty: 0,
  },
  {
    type: "General",
    code: "GE-004",
    name: "Broom - Nylon",
    notes: "Durable nylon broom for indoor and outdoor sweeping",
    buy: 100,
    sell: 200,
    qty: 33,
  },
  {
    type: "General",
    code: "GE-RO-001",
    name: "Mobile Money Service Fee",
    notes: "Customer service fee recorded without tracking physical stock",
    buy: 0,
    sell: 50,
    qty: 0,
    isRecord: true,
  },
  {
    type: "Clothes",
    code: "CL-VAR-001",
    name: "Cotton T-Shirt - Navy",
    notes: "Navy cotton T-shirt in a large size",
    buy: 350,
    sell: 650,
    qty: 8,
    hasVariants: true,
    variants: [
      { size: "Small", qty: 2 },
      { size: "Medium", qty: 0 },
      { size: "Large", qty: 4 },
      { size: "XL", qty: 2, buy: 380, sell: 700 },
    ],
  },
];

const DEV_SEED_PRODUCT_FAMILIES = [
  {
    type: "Clothes",
    prefix: "AP",
    products: [
      ["Cotton T-Shirt", 300, 550],
      ["Polo Shirt", 450, 800],
      ["School Uniform Shirt", 500, 850],
      ["School Trousers", 650, 1100],
      ["Boys School Shorts", 350, 600],
      ["Girls School Skirt", 400, 700],
      ["School Sweater", 700, 1200],
      ["Pullover Hoodie", 800, 1400],
      ["Denim Jeans", 900, 1600],
      ["Chino Trousers", 850, 1500],
      ["Ladies Leggings", 400, 750],
      ["Maxi Dress", 750, 1350],
      ["Ladies Blouse", 550, 950],
      ["Knitted Cardigan", 800, 1400],
      ["Cotton Nightdress", 600, 1050],
      ["Kitchen Apron", 250, 450],
      ["Light Raincoat", 900, 1550],
      ["Cotton Vest", 180, 320],
      ["Ankle Socks", 100, 180],
      ["School Tie", 150, 280],
      ["Cotton Headscarf", 220, 400],
      ["Baseball Cap", 250, 450],
      ["Leather Belt", 350, 650],
      ["Sports Shorts", 400, 700],
      ["Baby Romper", 350, 650],
    ],
    variants: [
      ["Small", 0.9],
      ["Medium", 0.95],
      ["Large", 1],
      ["XL", 1.1],
      ["XXL", 1.2],
    ],
  },
  {
    type: "Food",
    prefix: "FD",
    products: [
      ["Maize Flour", 140, 175],
      ["Wheat Flour", 160, 210],
      ["Pishori Rice", 280, 350],
      ["White Sugar", 130, 160],
      ["Dry Beans", 180, 240],
      ["Porridge Flour", 170, 230],
    ],
    variants: [
      ["250g", 0.3],
      ["500g", 0.55],
      ["1kg", 1],
      ["2kg", 1.9],
      ["5kg", 4.5],
    ],
  },
  {
    type: "Food",
    prefix: "FO",
    products: [
      ["Cooking Oil", 260, 320],
      ["Tea Leaves", 180, 240],
      ["Milk Powder", 250, 330],
      ["Tomato Sauce", 120, 170],
    ],
    variants: [
      ["250ml", 0.35],
      ["500ml", 0.6],
      ["1L", 1],
      ["2L", 1.85],
      ["5L", 4.2],
    ],
  },
  {
    type: "Plastics",
    prefix: "PL",
    products: [
      ["Round Washing Basin", 180, 300],
      ["Plastic Water Bucket", 250, 400],
      ["Rectangular Storage Tub", 300, 500],
      ["Pedal Waste Bin", 450, 750],
      ["Watering Can", 280, 450],
      ["Plastic Laundry Basket", 350, 600],
      ["Plastic Mixing Bowl", 120, 220],
      ["Lidded Storage Box", 400, 700],
    ],
    variants: [
      ["5L", 0.55],
      ["10L", 0.75],
      ["15L", 0.9],
      ["20L", 1],
      ["30L", 1.35],
    ],
  },
  {
    type: "Cosmetics",
    prefix: "CO",
    products: [
      ["Petroleum Jelly", 70, 130],
      ["Body Lotion", 180, 320],
      ["Moisturising Cream", 120, 220],
      ["Shampoo", 150, 260],
      ["Conditioner", 160, 280],
      ["Liquid Hand Soap", 100, 180],
      ["Hair Oil", 120, 220],
      ["Body Wash", 200, 350],
    ],
    variants: [
      ["50ml", 0.45],
      ["100ml", 0.65],
      ["200ml", 0.85],
      ["400ml", 1],
      ["750ml", 1.5],
    ],
  },
  {
    type: "Electronics",
    prefix: "EL",
    products: [
      ["LED Bulb", 90, 180],
      ["USB-C Phone Charger", 300, 600],
      ["USB-A Charging Cable", 120, 250],
      ["Four-Way Extension Cable", 350, 650],
      ["Wired Earphones", 180, 350],
      ["Rechargeable LED Torch", 400, 750],
      ["Bluetooth Mini Speaker", 900, 1600],
      ["Power Bank", 900, 1600],
      ["Electric Kettle", 1200, 1900],
      ["Portable FM Radio", 750, 1250],
    ],
    variants: [
      ["Economy", 0.8],
      ["Standard", 1],
      ["Premium", 1.35],
    ],
  },
  {
    type: "General",
    prefix: "GE",
    products: [
      ["A5 Exercise Book", 35, 70],
      ["Ballpoint Pen", 12, 25],
      ["AA Battery", 35, 65],
      ["Medium Padlock", 150, 280],
      ["Reusable Water Bottle", 180, 320],
      ["School Lunch Box", 250, 450],
      ["School Backpack", 700, 1200],
      ["Compact Umbrella", 300, 550],
      ["Nylon Broom", 100, 200],
      ["Kitchen Sponge", 25, 50],
    ],
    variants: [
      ["Single", 1],
      ["Pack of 2", 1.85],
    ],
  },
  {
    type: "Gas",
    prefix: "GA",
    products: [
      ["LPG Refill", 0, 0],
      ["Empty LPG Cylinder", 0, 0],
      ["LPG Cylinder with Refill", 0, 0],
    ],
    variants: [
      ["3kg", 0.3],
      ["6kg", 0.55],
      ["13kg", 1],
      ["22kg", 1.55],
      ["50kg", 3.2],
    ],
  },
];

const DEV_SEED_GAS_PRICES = [
  [
    [520, 700],
    [1050, 1400],
    [2200, 2850],
    [3600, 4600],
    [8200, 10200],
  ],
  [
    [1800, 2700],
    [2800, 3900],
    [5500, 7400],
    [8500, 11200],
    [18000, 23500],
  ],
  [
    [2300, 3350],
    [3800, 5300],
    [7700, 10250],
    [12100, 15800],
    [26200, 33700],
  ],
];

export const DEV_SEED_GENERATED_ITEMS = DEV_SEED_PRODUCT_FAMILIES.flatMap(
  (family, familyIndex) =>
    family.products.flatMap(([productName, buy, sell], productIndex) =>
      family.variants.map(([variant, multiplier], variantIndex) => {
        const gasPrice = DEV_SEED_GAS_PRICES[productIndex]?.[variantIndex];
        const buyPrice = gasPrice
          ? gasPrice[0]
          : Math.max(10, Math.round((buy * multiplier) / 10) * 10);
        const sellPrice = gasPrice
          ? gasPrice[1]
          : Math.max(buyPrice + 10, Math.round((sell * multiplier) / 10) * 10);
        return {
          type: family.type,
          code:
            family.prefix +
            "-" +
            String(productIndex + 1).padStart(2, "0") +
            "-" +
            String(variantIndex + 1).padStart(2, "0"),
          name: productName + " - " + variant,
          notes: productName + " in " + variant + " size or pack",
          buy: buyPrice,
          sell: sellPrice,
          qty:
            (familyIndex * 13 + productIndex * 7 + variantIndex * 3) % 17 ===
            0
              ? 0
              : 4 +
                ((familyIndex * 13 + productIndex * 7 + variantIndex * 3) %
                  22),
        };
      }),
    ),
);

export const DEV_SEED_SHOE_ITEMS = [
  {
    code: "SH-001",
    name: "School Shoes - Black",
    notes: "Black leather-look upper with reinforced sole",
    buy: 800,
    sell: 1400,
    sizes: [
      { size: "32", qty: 6 },
      { size: "34", qty: 4 },
      { size: "36", qty: 0 },
    ],
  },
  {
    code: "SH-002",
    name: "Nike Air Max Sneaker",
    notes: "Athletic sneaker with cushioned sole and breathable upper",
    buy: 2500,
    sell: 4200,
    sizes: [
      { size: "40", qty: 3 },
      { size: "42", qty: 5 },
      { size: "44", qty: 2 },
    ],
  },
  {
    code: "SH-003",
    name: "Ladies Sandals - Tan",
    notes: "Tan sandals with adjustable straps",
    buy: 600,
    sell: 1100,
    sizes: [
      { size: "37", qty: 7 },
      { size: "38", qty: 1 },
      { size: "39", qty: 0 },
    ],
  },
  {
    code: "SH-004",
    name: "Men's Official Shoes",
    notes: "Black official shoes with a polished formal finish",
    buy: 1800,
    sell: 3200,
    sizes: [
      { size: "41", qty: 4 },
      { size: "42", qty: 6 },
      { size: "43", qty: 3 },
    ],
  },
];

export const STAGING_SEED_STANDARD_ITEMS = [
  {
    type: "Clothes",
    code: "STG-CL-001",
    name: "Demo T-Shirt",
    notes: "Lightweight cotton shirt for Staging checks",
    buy: 300,
    sell: 550,
    qty: 8,
  },
  {
    type: "Plastics",
    code: "STG-PL-001",
    name: "Demo Bucket",
    notes: "Small plastic bucket for Staging checks",
    buy: 180,
    sell: 300,
    qty: 5,
  },
  {
    type: "Electronics",
    code: "STG-EL-001",
    name: "Demo LED Bulb",
    notes: "Low-watt LED bulb for Staging checks",
    buy: 120,
    sell: 220,
    qty: 10,
  },
  {
    type: "General",
    code: "STG-GE-001",
    name: "Demo Notebook",
    notes: "A5 notebook for Staging checks",
    buy: 40,
    sell: 80,
    qty: 12,
  },
  {
    type: "Food",
    code: "STG-FD-001",
    name: "Demo Maize Flour",
    notes: "Two-kilogram maize flour for Staging checks",
    buy: 130,
    sell: 170,
    qty: 6,
  },
];

export const STAGING_SEED_SHOE_ITEMS = [
  {
    code: "STG-SH-001",
    name: "Demo Canvas Shoes",
    notes: "Basic canvas shoes for Staging checks",
    buy: 650,
    sell: 950,
    sizes: [
      { size: "38", qty: 2 },
      { size: "40", qty: 3 },
      { size: "42", qty: 1 },
    ],
  },
];

export const STAGING_SEED_WISHLIST_NAMES = [
  "Staging Demo: Rain Boots",
  "Staging Demo: Reusable Shopping Bag",
  "Staging Demo: USB-C Cable",
  "Staging Demo: Storage Jar",
  "Staging Demo: School Socks",
  "Staging Demo: Rechargeable Torch",
];
