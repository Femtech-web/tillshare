import type { Role } from "../config.js";

// Every business below is a fictional demo participant whose Fiber node Tillshare operates on testnet.
export interface BrandProfile {
  id: "brand-a" | "brand-b";
  node: Role;
  name: string;
  craft: string;
  location: string;
  story: string;
}

export interface ConsignedProduct {
  sku: string;
  brandId: BrandProfile["id"];
  title: string;
  detail: string;
  image: string;
  retailPrice: bigint;
  brandShare: bigint;
  stock: number;
  // Used only by the outage scenario; priced above every real item so the node's memory of the
  // induced failure never caps routes for real products.
  scenarioOnly?: boolean;
}

const CKB = 100_000_000n;

export const RETAILER = {
  id: "retailer",
  name: "Common Room",
  kind: "Concept store",
  location: "Demo retailer · CKB testnet",
};

export const UPSTREAM = { id: "upstream", name: "Sparrow Clay Works", kind: "Raw materials supplier" };

export const BRANDS: BrandProfile[] = [
  {
    id: "brand-a",
    node: "brand-a",
    name: "Halden Ceramics",
    craft: "Wheel-thrown, hand-glazed ceramics",
    location: "Demo brand",
    story: "A two-person studio supplying cups and bowls to stores on consignment.",
  },
  {
    id: "brand-b",
    node: "brand-b",
    name: "Marrow Linen",
    craft: "Small-batch linen goods",
    location: "Demo brand",
    story: "Undyed linen woven in short runs and stocked by independent shops.",
  },
];

export const PRODUCTS: ConsignedProduct[] = [
  {
    sku: "HAL-CUP-01",
    brandId: "brand-a",
    title: "Speckled stoneware cup",
    detail: "Iron-flecked clay, satin glaze, 260 ml",
    image: "/products/cup.jpg",
    retailPrice: 12n * CKB,
    brandShare: 9n * CKB,
    stock: 5000,
  },
  {
    sku: "HAL-BWL-02",
    brandId: "brand-a",
    title: "Hand-painted bowl",
    detail: "Glazed earthenware, 18 cm, made to order",
    image: "/products/bowl.jpg",
    retailPrice: 18n * CKB,
    brandShare: 13n * CKB,
    stock: 3000,
  },
  {
    sku: "MAR-TOT-01",
    brandId: "brand-b",
    title: "Undyed linen tote",
    detail: "Heavyweight linen, natural",
    image: "/products/tote.jpg",
    retailPrice: 15n * CKB,
    brandShare: 11n * CKB,
    stock: 4000,
  },
  {
    sku: "MAR-THR-02",
    brandId: "brand-b",
    title: "Linen throw",
    detail: "130 × 170 cm, stonewashed",
    image: "/products/throw.jpg",
    retailPrice: 24n * CKB,
    brandShare: 18n * CKB,
    stock: 2000,
  },
];

PRODUCTS.push({
  sku: "MAR-OUTAGE-TEST",
  brandId: "brand-b",
  title: "Outage test order",
  detail: "Scenario-only item for the brand-failure test",
  image: "/products/throw.jpg",
  retailPrice: 80n * CKB,
  brandShare: 60n * CKB,
  stock: 100000,
  scenarioOnly: true,
});

export const productBySku = (sku: string) => PRODUCTS.find((p) => p.sku === sku);
export const brandById = (id: string) => BRANDS.find((b) => b.id === id);
