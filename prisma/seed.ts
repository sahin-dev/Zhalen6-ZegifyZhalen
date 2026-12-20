import 'dotenv/config';

import { hash } from 'bcrypt';
import {
  BusinessVerificationStatus,
  DocumentVerificationStatus,
  NotificationChannel,
  NotificationLevel,
  NotificationType,
  OrderStatus,
  PaymentPurpose,
  PaymentStatus,
  PoliyType,
  PrismaClient,
  PromotionPlan,
  PromotionStatus,
  SellerDocumentType,
  SupportTicketStatus,
  UserRole,
} from '../generated/prisma/client';
import { withMongoNullDefaults } from '../src/prisma/mongo-null-defaults';
import {
  defaultPrivacyPolicy,
  defaultTermsPolicy,
} from '../src/modules/site-policy/default-policies';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required to seed the database');
}

const prisma = withMongoNullDefaults(
  new PrismaClient({ datasourceUrl: connectionString }),
);

const ids = {
  buyer: '00000000-0000-4000-8000-000000000001',
  seller: '00000000-0000-4000-8000-000000000002',
  admin: '00000000-0000-4000-8000-000000000003',
  secondSeller: '00000000-0000-4000-8000-000000000004',
  secondBuyer: '00000000-0000-4000-8000-000000000005',
  secondBusinessProfile: '01000000-0000-4000-8000-000000000002',
  secondBuyerOrder: '50000000-0000-4000-8000-000000000003',
  secondBuyerPayment: '53000000-0000-4000-8000-000000000002',
  businessProfile: '01000000-0000-4000-8000-000000000001',
  businessLicense: '02000000-0000-4000-8000-000000000001',
  taxCertificate: '02000000-0000-4000-8000-000000000002',
  cart: '40000000-0000-4000-8000-000000000001',
  order: '50000000-0000-4000-8000-000000000001',
  pendingOrder: '50000000-0000-4000-8000-000000000002',
  orderItemOne: '51000000-0000-4000-8000-000000000001',
  orderItemTwo: '51000000-0000-4000-8000-000000000002',
  pendingOrderItem: '51000000-0000-4000-8000-000000000003',
  orderLog: '52000000-0000-4000-8000-000000000001',
  pendingOrderLog: '52000000-0000-4000-8000-000000000002',
  payment: '53000000-0000-4000-8000-000000000001',
  promotion: '60000000-0000-4000-8000-000000000001',
  conversation: '70000000-0000-4000-8000-000000000001',
  buyerMessage: '71000000-0000-4000-8000-000000000001',
  sellerMessage: '71000000-0000-4000-8000-000000000002',
  buyerNotification: '80000000-0000-4000-8000-000000000001',
  sellerNotification: '80000000-0000-4000-8000-000000000002',
  support: '90000000-0000-4000-8000-000000000001',
  privacy: 'a0000000-0000-4000-8000-000000000001',
  terms: 'a0000000-0000-4000-8000-000000000002',
} as const;

const unsplash = (id: string, width = 900) =>
  `https://images.unsplash.com/photo-${id}?w=${width}`;
const logo = (id: string) =>
  `https://images.unsplash.com/photo-${id}?w=256&h=256&fit=crop`;

const categories = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    title: 'Electronics',
    icon: 'devices',
    logo_url: logo('1583394838336-acd977736f90'),
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    title: 'Fashion & Apparel',
    icon: 'checkroom',
    logo_url: logo('1521572163474-6864f9cf17ab'),
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    title: 'Home & Furniture',
    icon: 'chair',
    logo_url: logo('1586023492125-27b2c045efd7'),
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    title: 'Beauty & Personal Care',
    icon: 'spa',
    logo_url: logo('1596462502278-27bfdc403348'),
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    title: 'Sports & Fitness',
    icon: 'fitness_center',
    logo_url: logo('1544367567-0f2fcb009e0b'),
  },
  {
    id: '10000000-0000-4000-8000-000000000006',
    title: 'Books & Stationery',
    icon: 'menu_book',
    logo_url: logo('1495446815901-a7297e633e8d'),
  },
  {
    id: '10000000-0000-4000-8000-000000000007',
    title: 'Toys & Kids',
    icon: 'toys',
    logo_url: logo('1587654780291-39c9404d746b'),
  },
  {
    id: '10000000-0000-4000-8000-000000000008',
    title: 'Groceries & Gourmet',
    icon: 'local_grocery_store',
    logo_url: logo('1542838132-92c53300491e'),
  },
] as const;

type SellerKey = 'primary' | 'secondary';

const brands: Array<{
  id: string;
  title: string;
  image_url: string;
  seller: SellerKey;
}> = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    title: 'Zegify Tech',
    image_url: unsplash('1498049794561-7780e7231661', 400),
    seller: 'primary',
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    title: 'Urban Thread',
    image_url: unsplash('1445205170230-053b83016050', 400),
    seller: 'primary',
  },
  {
    id: '20000000-0000-4000-8000-000000000003',
    title: 'Living Space',
    image_url: unsplash('1555041469-a586c61ea9bc', 400),
    seller: 'secondary',
  },
  {
    id: '20000000-0000-4000-8000-000000000004',
    title: 'Active Peak',
    image_url: unsplash('1461896836934-ffe607ba8211', 400),
    seller: 'primary',
  },
  {
    id: '20000000-0000-4000-8000-000000000005',
    title: 'Glow Botanica',
    image_url: unsplash('1608571423902-eed4a5ad8108', 400),
    seller: 'secondary',
  },
  {
    id: '20000000-0000-4000-8000-000000000006',
    title: 'Paper Trail',
    image_url: unsplash('1512820790803-83ca734da794', 400),
    seller: 'primary',
  },
  {
    id: '20000000-0000-4000-8000-000000000007',
    title: 'Little Explorers',
    image_url: unsplash('1515488042361-ee00e0ddd4e4', 400),
    seller: 'secondary',
  },
  {
    id: '20000000-0000-4000-8000-000000000008',
    title: 'Harvest Table',
    image_url: unsplash('1610832958506-aa56368176cf', 400),
    seller: 'secondary',
  },
];

interface SeedProduct {
  id: string;
  title: string;
  description: string;
  image_urls: readonly string[];
  price: number;
  sizes: string;
  stock: number;
  brand_id: string;
  category_id: string;
  /** Defaults to the primary demo seller. */
  seller?: SellerKey;
  is_featured?: boolean;
  is_exclusive?: boolean;
}

const productId = (n: number) =>
  `30000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

const products: SeedProduct[] = [
  {
    id: productId(1),
    title: 'Wireless Noise-Cancelling Headphones',
    description:
      'Comfortable over-ear headphones with active noise cancellation and long battery life.',
    image_urls: [
      unsplash('1505740420928-5e560c06d30e'),
      unsplash('1484704849700-f032a568e944'),
      unsplash('1545127398-14699f92334b'),
    ],
    price: 129.99,
    sizes: 'One size',
    stock: 35,
    brand_id: brands[0].id,
    category_id: categories[0].id,
    is_featured: true,
  },
  {
    id: productId(2),
    title: 'Smart Fitness Watch',
    description:
      'Daily activity, sleep and heart-rate tracking in a water-resistant design.',
    image_urls: [
      unsplash('1523275335684-37898b6baf30'),
      unsplash('1579586337278-3befd40fd17a'),
      unsplash('1544117519-31a4b719223d'),
    ],
    price: 89.5,
    sizes: '40mm, 44mm',
    stock: 28,
    brand_id: brands[0].id,
    category_id: categories[0].id,
    is_featured: true,
  },
  {
    id: productId(3),
    title: 'Classic Everyday Sneakers',
    description:
      'Lightweight everyday sneakers with a cushioned sole and breathable upper.',
    image_urls: [
      unsplash('1542291026-7eec264c27ff'),
      unsplash('1549298916-b41d501d3772'),
      unsplash('1600269452121-4f2416e55c28'),
    ],
    price: 74.0,
    sizes: '39, 40, 41, 42, 43',
    stock: 42,
    brand_id: brands[1].id,
    category_id: categories[1].id,
  },
  {
    id: productId(4),
    title: 'Minimal Lounge Chair',
    description:
      'A supportive modern lounge chair suitable for living rooms and reading corners.',
    image_urls: [
      unsplash('1567538096630-e0c55bd6374c'),
      unsplash('1503602642458-232111445657'),
      unsplash('1592078615290-033ee584e267'),
    ],
    price: 219.0,
    sizes: 'Standard',
    stock: 12,
    brand_id: brands[2].id,
    category_id: categories[2].id,
    is_exclusive: true,
  },
  {
    id: productId(5),
    title: 'Training Duffel Bag',
    description:
      'Durable gym bag with shoe compartment, bottle pocket and adjustable strap.',
    image_urls: [
      unsplash('1553062407-98eeb64c6a62'),
      unsplash('1558603668-6570496b66f8'),
      unsplash('1622560480605-d83c853bc5c3'),
    ],
    price: 46.75,
    sizes: '30L',
    stock: 50,
    brand_id: brands[3].id,
    category_id: categories[4].id,
  },
  {
    id: productId(6),
    title: 'Instant Print Camera',
    description:
      'Point-and-shoot instant camera with built-in flash and selfie mirror. Prints credit-card sized photos in seconds.',
    image_urls: [unsplash('1526170375885-4d8ecf77b99f')],
    price: 99.0,
    sizes: 'One size',
    stock: 18,
    brand_id: brands[0].id,
    category_id: categories[0].id,
  },
  {
    id: productId(7),
    title: '14-inch Ultrabook Laptop',
    description:
      'Aluminium 14-inch laptop with a backlit keyboard, all-day battery and fast SSD storage.',
    image_urls: [
      unsplash('1517336714731-489689fd1ca8'),
      unsplash('1498049794561-7780e7231661'),
    ],
    price: 1099.0,
    sizes: '16GB / 512GB, 32GB / 1TB',
    stock: 9,
    brand_id: brands[0].id,
    category_id: categories[0].id,
    is_exclusive: true,
  },
  {
    id: productId(8),
    title: '6.1-inch Smartphone',
    description:
      'Edge-to-edge OLED display, dual camera system and fast wireless charging.',
    image_urls: [unsplash('1511707171634-5f897ff02aa9')],
    price: 699.0,
    sizes: '128GB, 256GB',
    stock: 20,
    brand_id: brands[0].id,
    category_id: categories[0].id,
    is_featured: true,
  },
  {
    id: productId(9),
    title: 'Portable Waterproof Speaker',
    description:
      'IP67 waterproof Bluetooth speaker with punchy bass and 12 hours of playtime.',
    image_urls: [unsplash('1608043152269-423dbba4e7e1')],
    price: 59.99,
    sizes: 'One size',
    stock: 40,
    brand_id: brands[0].id,
    category_id: categories[0].id,
  },
  {
    id: productId(10),
    title: 'Essential Cotton Crew T-Shirt',
    description:
      'Soft 100% combed cotton tee with a regular fit that holds its shape wash after wash.',
    image_urls: [unsplash('1521572163474-6864f9cf17ab')],
    price: 18.5,
    sizes: 'S, M, L, XL',
    stock: 120,
    brand_id: brands[1].id,
    category_id: categories[1].id,
  },
  {
    id: productId(11),
    title: 'Classic Leather Biker Jacket',
    description:
      'Genuine leather biker jacket with asymmetric zip, quilted lining and three zip pockets.',
    image_urls: [unsplash('1551028719-00167b16eac5')],
    price: 189.0,
    sizes: 'S, M, L, XL',
    stock: 15,
    brand_id: brands[1].id,
    category_id: categories[1].id,
    is_exclusive: true,
  },
  {
    id: productId(12),
    title: 'Distressed Slim-Fit Jeans',
    description:
      'Stretch denim jeans with a slim fit, subtle distressing and a mid-rise waist.',
    image_urls: [unsplash('1541099649105-f69ad21f3246')],
    price: 54.0,
    sizes: '28, 30, 32, 34, 36',
    stock: 60,
    brand_id: brands[1].id,
    category_id: categories[1].id,
  },
  {
    id: productId(13),
    title: 'Knit Fringe Poncho',
    description:
      'Lightweight open-knit poncho with fringe trim, an easy layer for cool evenings.',
    image_urls: [unsplash('1434389677669-e08b4cac3105')],
    price: 39.9,
    sizes: 'One size',
    stock: 25,
    brand_id: brands[1].id,
    category_id: categories[1].id,
  },
  {
    id: productId(14),
    title: 'Suede Brogue Shoes',
    description:
      'Hand-finished suede brogues with a leather sole and cushioned insole.',
    image_urls: [unsplash('1560343090-f0409e92791a')],
    price: 95.0,
    sizes: '40, 41, 42, 43, 44',
    stock: 22,
    brand_id: brands[1].id,
    category_id: categories[1].id,
  },
  {
    id: productId(15),
    title: 'Industrial Floor Lamp',
    description:
      'Matte steel floor lamp with an adjustable dome shade and E27 bulb socket.',
    image_urls: [unsplash('1507473885765-e6ed057f782c')],
    price: 79.0,
    sizes: 'Standard',
    stock: 30,
    brand_id: brands[2].id,
    category_id: categories[2].id,
    seller: 'secondary',
  },
  {
    id: productId(16),
    title: 'Scandinavian Bistro Dining Set',
    description:
      'Round oak-veneer table with two matching chairs, ideal for small kitchens and balconies.',
    image_urls: [unsplash('1519710164239-da123dc03ef4')],
    price: 349.0,
    sizes: 'Table + 2 chairs',
    stock: 6,
    brand_id: brands[2].id,
    category_id: categories[2].id,
    seller: 'secondary',
    is_featured: true,
  },
  {
    id: productId(17),
    title: 'Hydrating Facial Serum',
    description:
      'Lightweight serum with hyaluronic acid and niacinamide for daily hydration.',
    image_urls: [
      unsplash('1608571423902-eed4a5ad8108'),
      unsplash('1580870069867-74c57ee1bb07'),
    ],
    price: 24.0,
    sizes: '30ml',
    stock: 80,
    brand_id: brands[4].id,
    category_id: categories[3].id,
    seller: 'secondary',
    is_featured: true,
  },
  {
    id: productId(18),
    title: 'Daily Skincare Trio',
    description:
      'Cleanser, moisturiser and night cream set for a simple three-step routine.',
    image_urls: [unsplash('1571781926291-c477ebfd024b')],
    price: 42.0,
    sizes: 'Set',
    stock: 45,
    brand_id: brands[4].id,
    category_id: categories[3].id,
    seller: 'secondary',
  },
  {
    id: productId(19),
    title: 'Pro Makeup Brush Set',
    description:
      'Twelve soft synthetic brushes for foundation, powder, contour and eyes.',
    image_urls: [unsplash('1596462502278-27bfdc403348')],
    price: 29.99,
    sizes: '12 pieces',
    stock: 70,
    brand_id: brands[4].id,
    category_id: categories[3].id,
    seller: 'secondary',
  },
  {
    id: productId(20),
    title: 'Gentle Body Lotion',
    description:
      'Fast-absorbing, fragrance-free body lotion for sensitive skin.',
    image_urls: [unsplash('1620916566398-39f1143ab7be')],
    price: 16.5,
    sizes: '250ml',
    stock: 90,
    brand_id: brands[4].id,
    category_id: categories[3].id,
    seller: 'secondary',
  },
  {
    id: productId(21),
    title: 'Non-Slip Yoga Mat',
    description:
      '6mm cushioned yoga mat with a textured non-slip surface and carry strap.',
    image_urls: [unsplash('1544367567-0f2fcb009e0b')],
    price: 34.0,
    sizes: '6mm',
    stock: 55,
    brand_id: brands[3].id,
    category_id: categories[4].id,
  },
  {
    id: productId(22),
    title: 'Olympic Barbell Weight Set',
    description:
      'Steel barbell with rubber-coated plates and spring collars for home strength training.',
    image_urls: [unsplash('1517836357463-d25dfeac3438')],
    price: 249.0,
    sizes: '20kg, 40kg',
    stock: 10,
    brand_id: brands[3].id,
    category_id: categories[4].id,
    is_exclusive: true,
  },
  {
    id: productId(23),
    title: 'Startup Classics Book Bundle',
    description:
      'Six best-selling business and entrepreneurship books in paperback.',
    image_urls: [unsplash('1512820790803-83ca734da794')],
    price: 64.0,
    sizes: '6 books',
    stock: 25,
    brand_id: brands[5].id,
    category_id: categories[5].id,
  },
  {
    id: productId(24),
    title: 'Hardcover Reading Collection',
    description:
      'A curated set of four classic novels in cloth-bound hardcover editions.',
    image_urls: [unsplash('1495446815901-a7297e633e8d')],
    price: 48.0,
    sizes: '4 books',
    stock: 30,
    brand_id: brands[5].id,
    category_id: categories[5].id,
  },
  {
    id: productId(25),
    title: 'Creative Building Bricks',
    description:
      '1,000 compatible building bricks in assorted colours with a storage tub.',
    image_urls: [unsplash('1587654780291-39c9404d746b')],
    price: 39.0,
    sizes: '1000 pieces',
    stock: 40,
    brand_id: brands[6].id,
    category_id: categories[6].id,
    seller: 'secondary',
    is_featured: true,
  },
  {
    id: productId(26),
    title: 'Retro Tin Robot Set',
    description:
      'Three wind-up tin robots with classic styling, a great gift for collectors.',
    image_urls: [unsplash('1558060370-d644479cb6f7')],
    price: 44.0,
    sizes: 'Set of 3',
    stock: 12,
    brand_id: brands[6].id,
    category_id: categories[6].id,
    seller: 'secondary',
  },
  {
    id: productId(27),
    title: 'Baby Discovery Play Set',
    description:
      'Soft plush animals, stacking toys and a fabric book for babies aged 0 to 24 months.',
    image_urls: [unsplash('1515488042361-ee00e0ddd4e4')],
    price: 27.5,
    sizes: '0-24 months',
    stock: 35,
    brand_id: brands[6].id,
    category_id: categories[6].id,
    seller: 'secondary',
  },
  {
    id: productId(28),
    title: 'Single-Origin Arabica Coffee Beans',
    description:
      'Medium-roast whole beans with notes of chocolate and citrus, roasted weekly.',
    image_urls: [unsplash('1447933601403-0c6688de566e')],
    price: 16.0,
    sizes: '250g, 500g, 1kg',
    stock: 100,
    brand_id: brands[7].id,
    category_id: categories[7].id,
    seller: 'secondary',
  },
  {
    id: productId(29),
    title: 'Cold-Pressed Extra Virgin Olive Oil',
    description:
      'First cold-pressed olive oil from a single estate, bottled in dark glass.',
    image_urls: [unsplash('1474979266404-7eaacbcd87c5')],
    price: 14.5,
    sizes: '500ml, 1L',
    stock: 80,
    brand_id: brands[7].id,
    category_id: categories[7].id,
    seller: 'secondary',
  },
  {
    id: productId(30),
    title: 'Seasonal Fresh Fruit Box',
    description:
      'A hand-packed box of seasonal fruit delivered the day after picking.',
    image_urls: [unsplash('1610832958506-aa56368176cf')],
    price: 32.0,
    sizes: 'Small, Large',
    stock: 25,
    brand_id: brands[7].id,
    category_id: categories[7].id,
    seller: 'secondary',
  },
];

/** Verified-purchase reviews (each reviewer has a completed order for it). */
const reviews: Array<{
  id: string;
  product: number;
  reviewer: 'buyer' | 'secondBuyer';
  rating: number;
  comment: string;
}> = [
  {
    id: '31000000-0000-4000-8000-000000000001',
    product: 0,
    reviewer: 'buyer',
    rating: 5,
    comment:
      'Noise cancelling is excellent on flights and the battery easily lasts a week of commuting.',
  },
  {
    id: '31000000-0000-4000-8000-000000000002',
    product: 1,
    reviewer: 'buyer',
    rating: 4,
    comment:
      'Accurate step and sleep tracking. The strap could be a little softer, otherwise great.',
  },
  {
    id: '31000000-0000-4000-8000-000000000003',
    product: 0,
    reviewer: 'secondBuyer',
    rating: 4,
    comment:
      'Very comfortable for long sessions. Bass is strong, highs are clear.',
  },
  {
    id: '31000000-0000-4000-8000-000000000004',
    product: 16,
    reviewer: 'secondBuyer',
    rating: 5,
    comment:
      'Absorbs quickly and my skin feels hydrated all day. Will buy again.',
  },
  {
    id: '31000000-0000-4000-8000-000000000005',
    product: 27,
    reviewer: 'secondBuyer',
    rating: 5,
    comment: 'Fresh roast, rich aroma and a smooth cup. Arrived well packed.',
  },
];

async function upsertPolicy(
  id: string,
  type: (typeof PoliyType)[keyof typeof PoliyType],
  content: string,
) {
  const existing = await prisma.sitePolicy.findFirst({ where: { type } });
  if (existing) {
    return prisma.sitePolicy.update({
      where: { id: existing.id },
      data: { content },
    });
  }
  return prisma.sitePolicy.create({ data: { id, type, content } });
}

async function main() {
  const password = await hash('Zegify123!', 12);
  // Messaging requires accepted terms; demo accounts accept them up front.
  const termsAcceptedAt = new Date('2026-01-01T00:00:00Z');

  const buyer = await prisma.user.upsert({
    where: { email: 'buyer@zegify.local' },
    update: {
      full_name: 'Demo Buyer',
      phone: '+8801700000001',
      address: 'Dhanmondi, Dhaka 1209',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      is_blocked: false,
      role: UserRole.BUYER,
    },
    create: {
      id: ids.buyer,
      full_name: 'Demo Buyer',
      email: 'buyer@zegify.local',
      phone: '+8801700000001',
      address: 'Dhanmondi, Dhaka 1209',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      role: UserRole.BUYER,
    },
  });

  const seller = await prisma.user.upsert({
    where: { email: 'seller@zegify.local' },
    update: {
      full_name: 'Demo Seller',
      phone: '+8801700000002',
      address: 'Banani, Dhaka 1213',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      is_blocked: false,
      role: UserRole.SELLER,
    },
    create: {
      id: ids.seller,
      full_name: 'Demo Seller',
      email: 'seller@zegify.local',
      phone: '+8801700000002',
      address: 'Banani, Dhaka 1213',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      role: UserRole.SELLER,
    },
  });

  await prisma.user.upsert({
    where: { email: 'admin@zegify.local' },
    update: {
      full_name: 'Demo Admin',
      phone: '+8801700000003',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      is_blocked: false,
      role: UserRole.ADMIN,
    },
    create: {
      id: ids.admin,
      full_name: 'Demo Admin',
      email: 'admin@zegify.local',
      phone: '+8801700000003',
      address: 'Gulshan, Dhaka 1212',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      role: UserRole.ADMIN,
    },
  });

  const secondSeller = await prisma.user.upsert({
    where: { email: 'seller2@zegify.local' },
    update: {
      full_name: 'Northwind Living',
      phone: '+8801700000004',
      address: 'Uttara Sector 7, Dhaka 1230',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      is_blocked: false,
      role: UserRole.SELLER,
    },
    create: {
      id: ids.secondSeller,
      full_name: 'Northwind Living',
      email: 'seller2@zegify.local',
      phone: '+8801700000004',
      address: 'Uttara Sector 7, Dhaka 1230',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      role: UserRole.SELLER,
    },
  });

  const secondBuyer = await prisma.user.upsert({
    where: { email: 'buyer2@zegify.local' },
    update: {
      full_name: 'Nadia Rahman',
      phone: '+8801700000005',
      address: 'Agrabad, Chattogram 4100',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      is_blocked: false,
      role: UserRole.BUYER,
    },
    create: {
      id: ids.secondBuyer,
      full_name: 'Nadia Rahman',
      email: 'buyer2@zegify.local',
      phone: '+8801700000005',
      address: 'Agrabad, Chattogram 4100',
      hashed_password: password,
      email_verified: true,
      terms_accepted_at: termsAcceptedAt,
      role: UserRole.BUYER,
    },
  });

  const sellerIdFor = (key: SellerKey = 'primary') =>
    key === 'secondary' ? secondSeller.id : seller.id;

  const secondProfile = {
    business_name: 'Northwind Living',
    category: 'Home, Beauty & Gourmet',
    registration_number: 'DEMO-REG-2026-002',
    tax_number: 'DEMO-TAX-002',
    business_email: 'seller2@zegify.local',
    business_phone: '+8801700000004',
    business_address: 'Uttara Sector 7, Dhaka 1230',
    city: 'Dhaka',
    zip_code: '1230',
    website_url: 'https://example.com/northwind-living',
    description: 'Development-only demonstration seller profile.',
    status: BusinessVerificationStatus.APPROVED,
  };
  await prisma.businessProfile.upsert({
    where: { seller_id: secondSeller.id },
    update: { ...secondProfile, rejection_reason: null },
    create: {
      id: ids.secondBusinessProfile,
      seller_id: secondSeller.id,
      ...secondProfile,
    },
  });

  await prisma.businessProfile.upsert({
    where: { seller_id: seller.id },
    update: {
      business_name: 'Zegify Demo Store',
      category: 'General Marketplace',
      registration_number: 'DEMO-REG-2026-001',
      tax_number: 'DEMO-TAX-001',
      business_email: 'seller@zegify.local',
      business_phone: '+8801700000002',
      business_address: 'Banani, Dhaka 1213',
      city: 'Dhaka',
      zip_code: '1213',
      website_url: 'https://example.com/zegify-demo',
      description: 'Development-only demonstration seller profile.',
      status: BusinessVerificationStatus.APPROVED,
      rejection_reason: null,
    },
    create: {
      id: ids.businessProfile,
      seller_id: seller.id,
      business_name: 'Zegify Demo Store',
      category: 'General Marketplace',
      registration_number: 'DEMO-REG-2026-001',
      tax_number: 'DEMO-TAX-001',
      business_email: 'seller@zegify.local',
      business_phone: '+8801700000002',
      business_address: 'Banani, Dhaka 1213',
      city: 'Dhaka',
      zip_code: '1213',
      website_url: 'https://example.com/zegify-demo',
      description: 'Development-only demonstration seller profile.',
      status: BusinessVerificationStatus.APPROVED,
    },
  });

  for (const document of [
    {
      id: ids.businessLicense,
      type: SellerDocumentType.BUSINESS_LICENSE,
      file_url:
        'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
    },
    {
      id: ids.taxCertificate,
      type: SellerDocumentType.TAX_CERTIFICATE,
      file_url:
        'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
    },
  ]) {
    await prisma.sellerDocument.upsert({
      where: { id: document.id },
      update: {
        seller_id: seller.id,
        type: document.type,
        file_url: document.file_url,
        status: DocumentVerificationStatus.APPROVED,
        rejection_reason: null,
      },
      create: {
        ...document,
        seller_id: seller.id,
        status: DocumentVerificationStatus.APPROVED,
      },
    });
  }

  for (const category of categories) {
    await prisma.productCategory.upsert({
      where: { id: category.id },
      update: {
        title: category.title,
        icon: category.icon,
        logo_url: category.logo_url,
      },
      create: category,
    });
  }

  // MongoDB `_id` is immutable, so `id` only goes into the create branch.
  for (const { id, seller: owner, ...brand } of brands) {
    const data = { ...brand, seller_id: sellerIdFor(owner) };
    await prisma.brand.upsert({
      where: { id },
      update: data,
      create: { id, ...data },
    });
  }

  for (const {
    id,
    seller: owner,
    is_featured = false,
    is_exclusive = false,
    ...product
  } of products) {
    const data = {
      ...product,
      image_urls: [...product.image_urls],
      seller_id: sellerIdFor(owner),
      is_published: true,
      is_featured,
      is_exclusive,
    };
    await prisma.product.upsert({
      where: { id },
      update: data,
      create: { id, ...data },
    });
  }

  const cart = await prisma.cart.upsert({
    where: { user_id: buyer.id },
    update: {},
    create: { id: ids.cart, user_id: buyer.id },
  });
  for (const [index, product] of products.slice(2, 4).entries()) {
    await prisma.cartItem.upsert({
      where: {
        cart_id_product_id_selected_size: {
          cart_id: cart.id,
          product_id: product.id,
          selected_size: '',
        },
      },
      update: { quantity: index + 1 },
      create: {
        id: `41000000-0000-4000-8000-00000000000${index + 1}`,
        cart_id: cart.id,
        product_id: product.id,
        quantity: index + 1,
        selected_size: '',
      },
    });
  }

  await prisma.order.upsert({
    where: { id: ids.order },
    update: {
      user_id: buyer.id,
      status: OrderStatus.completed,
      total: 318.99,
      delivery_fee: 10,
      delivery_address: 'Dhanmondi, Dhaka 1209',
    },
    create: {
      id: ids.order,
      user_id: buyer.id,
      status: OrderStatus.completed,
      total: 318.99,
      delivery_fee: 10,
      delivery_address: 'Dhanmondi, Dhaka 1209',
    },
  });

  for (const item of [
    {
      id: ids.orderItemOne,
      product: products[0],
      quantity: 1,
    },
    {
      id: ids.orderItemTwo,
      product: products[1],
      quantity: 2,
    },
  ]) {
    const category = categories.find(
      (entry) => entry.id === item.product.category_id,
    )!;
    const data = {
      order_id: ids.order,
      item_image_urls: [...item.product.image_urls],
      item_title: item.product.title,
      item_category_name: category.title,
      item_available_sizes: item.product.sizes,
      item_unit_price: item.product.price,
      item_quantity: item.quantity.toString(),
      product_id: item.product.id,
      seller_id: seller.id,
    };
    await prisma.orderItem.upsert({
      where: { id: item.id },
      update: data,
      create: { id: item.id, ...data },
    });
  }

  await prisma.orderLog.upsert({
    where: { id: ids.orderLog },
    update: { order_id: ids.order, title: 'Demo order completed' },
    create: {
      id: ids.orderLog,
      order_id: ids.order,
      title: 'Demo order completed',
    },
  });

  await prisma.order.upsert({
    where: { id: ids.pendingOrder },
    update: {
      user_id: buyer.id,
      status: OrderStatus.pending,
      total: 158,
      delivery_fee: 10,
      delivery_address: 'Dhanmondi, Dhaka 1209',
    },
    create: {
      id: ids.pendingOrder,
      user_id: buyer.id,
      status: OrderStatus.pending,
      total: 158,
      delivery_fee: 10,
      delivery_address: 'Dhanmondi, Dhaka 1209',
    },
  });

  await prisma.orderItem.upsert({
    where: { id: ids.pendingOrderItem },
    update: {
      order_id: ids.pendingOrder,
      item_image_urls: [...products[2].image_urls],
      item_title: products[2].title,
      item_category_name: categories[1].title,
      item_available_sizes: products[2].sizes,
      item_unit_price: products[2].price,
      item_quantity: '2',
      product_id: products[2].id,
      seller_id: seller.id,
    },
    create: {
      id: ids.pendingOrderItem,
      order_id: ids.pendingOrder,
      item_image_urls: [...products[2].image_urls],
      item_title: products[2].title,
      item_category_name: categories[1].title,
      item_available_sizes: products[2].sizes,
      item_unit_price: products[2].price,
      item_quantity: '2',
      product_id: products[2].id,
      seller_id: seller.id,
    },
  });

  await prisma.orderLog.upsert({
    where: { id: ids.pendingOrderLog },
    update: { order_id: ids.pendingOrder, title: 'Order created' },
    create: {
      id: ids.pendingOrderLog,
      order_id: ids.pendingOrder,
      title: 'Order created',
    },
  });

  // Stable seller-order fixtures let every status tab be tested without
  // depending on orders created manually in a previous development session.
  const statusFixtures = [
    OrderStatus.accepted,
    OrderStatus.on_the_way,
    OrderStatus.waiting_for_admin_approval,
    OrderStatus.approved,
    OrderStatus.rejected,
    OrderStatus.cancelled,
  ] as const;
  for (const [index, status] of statusFixtures.entries()) {
    const suffix = (index + 10).toString().padStart(12, '0');
    const orderId = `50000000-0000-4000-8000-${suffix}`;
    const itemId = `51000000-0000-4000-8000-${suffix}`;
    const logId = `52000000-0000-4000-8000-${suffix}`;
    const product = products[(index + 1) % products.length];
    const category = categories.find(
      (entry) => entry.id === product.category_id,
    )!;
    const quantity = index + 1;
    const total = Number((product.price * quantity + 10).toFixed(2));

    await prisma.order.upsert({
      where: { id: orderId },
      update: {
        user_id: buyer.id,
        status,
        total,
        delivery_fee: 10,
        delivery_address: 'Dhanmondi, Dhaka 1209',
      },
      create: {
        id: orderId,
        user_id: buyer.id,
        status,
        total,
        delivery_fee: 10,
        delivery_address: 'Dhanmondi, Dhaka 1209',
      },
    });
    await prisma.orderItem.upsert({
      where: { id: itemId },
      update: {
        order_id: orderId,
        item_image_urls: [...product.image_urls],
        item_title: product.title,
        item_category_name: category.title,
        item_available_sizes: product.sizes,
        item_unit_price: product.price,
        item_quantity: quantity.toString(),
        product_id: product.id,
        seller_id: seller.id,
      },
      create: {
        id: itemId,
        order_id: orderId,
        item_image_urls: [...product.image_urls],
        item_title: product.title,
        item_category_name: category.title,
        item_available_sizes: product.sizes,
        item_unit_price: product.price,
        item_quantity: quantity.toString(),
        product_id: product.id,
        seller_id: seller.id,
      },
    });
    await prisma.orderLog.upsert({
      where: { id: logId },
      update: { order_id: orderId, title: `Demo order ${status}` },
      create: {
        id: logId,
        order_id: orderId,
        title: `Demo order ${status}`,
      },
    });
  }

  for (const product of [products[0], products[3]]) {
    await prisma.favorite.upsert({
      where: {
        user_id_product_id: {
          user_id: buyer.id,
          product_id: product.id,
        },
      },
      update: {},
      create: { user_id: buyer.id, product_id: product.id },
    });
  }

  await prisma.payment.upsert({
    where: { id: ids.payment },
    update: {
      user_id: buyer.id,
      purpose: PaymentPurpose.ORDER,
      status: PaymentStatus.SUCCEEDED,
      amount: 318.99,
      currency: 'usd',
      provider: 'seed',
      provider_payment_id: 'seed-order-payment-001',
      order_id: ids.order,
      promotion_id: null,
    },
    create: {
      id: ids.payment,
      user_id: buyer.id,
      purpose: PaymentPurpose.ORDER,
      status: PaymentStatus.SUCCEEDED,
      amount: 318.99,
      currency: 'usd',
      provider: 'seed',
      provider_payment_id: 'seed-order-payment-001',
      order_id: ids.order,
    },
  });

  const startsAt = new Date();
  const endsAt = new Date(startsAt);
  endsAt.setMonth(endsAt.getMonth() + 5);
  await prisma.promotionSubscription.upsert({
    where: { id: ids.promotion },
    update: {
      seller_id: seller.id,
      plan: PromotionPlan.PRO,
      status: PromotionStatus.ACTIVE,
      price: 39.99,
      duration_months: 5,
      startsAt,
      endsAt,
    },
    create: {
      id: ids.promotion,
      seller_id: seller.id,
      plan: PromotionPlan.PRO,
      status: PromotionStatus.ACTIVE,
      price: 39.99,
      duration_months: 5,
      startsAt,
      endsAt,
    },
  });
  for (const product of products.slice(0, 3)) {
    await prisma.promotionProduct.upsert({
      where: {
        promotion_id_product_id: {
          promotion_id: ids.promotion,
          product_id: product.id,
        },
      },
      update: {},
      create: { promotion_id: ids.promotion, product_id: product.id },
    });
  }

  const conversation = await prisma.conversation.upsert({
    where: {
      buyer_id_seller_id: { buyer_id: buyer.id, seller_id: seller.id },
    },
    update: { lastMessageAt: new Date() },
    create: {
      id: ids.conversation,
      buyer_id: buyer.id,
      seller_id: seller.id,
    },
  });
  for (const message of [
    {
      id: ids.buyerMessage,
      sender_id: buyer.id,
      text: 'Hello! Is the smart watch available?',
    },
    {
      id: ids.sellerMessage,
      sender_id: seller.id,
      text: 'Yes, it is in stock and ready to ship.',
    },
  ]) {
    const { id, ...fields } = message;
    await prisma.message.upsert({
      where: { id },
      update: { ...fields, conversation_id: conversation.id },
      create: { id, ...fields, conversation_id: conversation.id },
    });
  }

  for (const notification of [
    {
      id: ids.buyerNotification,
      user_id: buyer.id,
      title: 'Order delivered',
      text: 'Your demo order has been completed.',
      type: NotificationType.order_updated,
    },
    {
      id: ids.sellerNotification,
      user_id: seller.id,
      title: 'Promotion active',
      text: 'Your Pro promotion is now active.',
      type: NotificationType.promotion_updated,
    },
  ]) {
    const { id: _id, ...fields } = notification;
    await prisma.notification.upsert({
      where: { id: notification.id },
      update: {
        ...fields,
        channels: [NotificationChannel.Firebase],
        level: NotificationLevel.Critical,
      },
      create: {
        ...notification,
        channels: [NotificationChannel.Firebase],
        level: NotificationLevel.Critical,
      },
    });
  }

  await prisma.supportTicket.upsert({
    where: { id: ids.support },
    update: {
      user_id: buyer.id,
      subject: 'Demo support request',
      message: 'This ticket was created by the development database seed.',
      status: SupportTicketStatus.IN_PROGRESS,
      admin_response: 'The demo support request is being reviewed.',
    },
    create: {
      id: ids.support,
      user_id: buyer.id,
      subject: 'Demo support request',
      message: 'This ticket was created by the development database seed.',
      status: SupportTicketStatus.IN_PROGRESS,
      admin_response: 'The demo support request is being reviewed.',
    },
  });

  // A second buyer with a delivered multi-seller order, so the reviews below
  // are verified purchases.
  const secondOrderProducts = [products[0], products[16], products[27]];
  const secondOrderTotal = Number(
    (secondOrderProducts.reduce((sum, p) => sum + p.price, 0) + 10).toFixed(2),
  );
  const secondOrder = {
    user_id: secondBuyer.id,
    status: OrderStatus.completed,
    total: secondOrderTotal,
    delivery_fee: 10,
    delivery_address: 'Agrabad, Chattogram 4100',
  };
  await prisma.order.upsert({
    where: { id: ids.secondBuyerOrder },
    update: secondOrder,
    create: { id: ids.secondBuyerOrder, ...secondOrder },
  });
  for (const [index, product] of secondOrderProducts.entries()) {
    const itemId = `51000000-0000-4000-8000-${(100 + index).toString().padStart(12, '0')}`;
    const category = categories.find(
      (entry) => entry.id === product.category_id,
    )!;
    const data = {
      order_id: ids.secondBuyerOrder,
      item_image_urls: [...product.image_urls],
      item_title: product.title,
      item_category_name: category.title,
      item_available_sizes: product.sizes,
      item_unit_price: product.price,
      item_quantity: '1',
      product_id: product.id,
      seller_id: sellerIdFor(product.seller),
    };
    await prisma.orderItem.upsert({
      where: { id: itemId },
      update: data,
      create: { id: itemId, ...data },
    });
  }
  const secondPayment = {
    user_id: secondBuyer.id,
    purpose: PaymentPurpose.ORDER,
    status: PaymentStatus.SUCCEEDED,
    amount: secondOrderTotal,
    currency: 'usd',
    provider: 'seed',
    provider_payment_id: 'seed-order-payment-002',
    order_id: ids.secondBuyerOrder,
  };
  await prisma.payment.upsert({
    where: { id: ids.secondBuyerPayment },
    update: secondPayment,
    create: { id: ids.secondBuyerPayment, ...secondPayment },
  });

  const reviewers = { buyer: buyer.id, secondBuyer: secondBuyer.id };
  for (const review of reviews) {
    const data = {
      product_id: products[review.product].id,
      user_id: reviewers[review.reviewer],
      rating: review.rating,
      comment: review.comment,
      image_urls: [],
      is_verified_purchase: true,
    };
    await prisma.productReview.upsert({
      where: {
        product_id_user_id: {
          product_id: data.product_id,
          user_id: data.user_id,
        },
      },
      update: data,
      create: { id: review.id, ...data },
    });
  }

  // Keep the denormalised rating summary consistent with stored reviews.
  const ratings = await prisma.productReview.groupBy({
    by: ['product_id'],
    _avg: { rating: true },
    _count: { _all: true },
  });
  for (const product of products) {
    const summary = ratings.find((entry) => entry.product_id === product.id);
    await prisma.product.update({
      where: { id: product.id },
      data: {
        average_rating: Number((summary?._avg.rating ?? 0).toFixed(2)),
        review_count: summary?._count._all ?? 0,
      },
    });
  }

  await Promise.all([
    upsertPolicy(ids.privacy, PoliyType.Privacy, defaultPrivacyPolicy()),
    upsertPolicy(ids.terms, PoliyType.Terms, defaultTermsPolicy()),
  ]);

  const [userCount, categoryCount, brandCount, productCount, orderCount] =
    await Promise.all([
      prisma.user.count(),
      prisma.productCategory.count(),
      prisma.brand.count(),
      prisma.product.count(),
      prisma.order.count(),
    ]);

  console.log('Database seed completed.');
  console.table({
    users: userCount,
    categories: categoryCount,
    brands: brandCount,
    products: productCount,
    orders: orderCount,
  });
  console.log(
    'Demo accounts (password Zegify123!): buyer@, buyer2@, seller@, seller2@ and admin@zegify.local',
  );
}

main()
  .catch((error) => {
    console.error('Database seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
