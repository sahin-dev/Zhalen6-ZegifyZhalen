export class ProductResponseDto {
  id: string;
  title: string;
  description: string;
  image_urls: string[];
  price: number;
  sizes: string;
  is_published: boolean;
  is_featured: boolean;
  is_exclusive: boolean;
  verification_document_url?: string | null;
  stock: number;
  /** Per-size stock; [] for products without per-size tracking. */
  size_stocks: ProductSizeStockDto[];
  average_rating: number;
  review_count: number;
  favorite_count?: number;
  units_ordered?: number;
  order_count?: number;
  order_value?: number;
  promotion?: ProductPromotionDto;
  brand_id: string;
  category_id: string;
  seller_id: string;
  brand?: BrandDto;
  category?: ProductCategoryDto;
  seller?: ProductSellerDto;
  is_favorite?: boolean;
  favorited_at?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export class ProductSizeStockDto {
  size: string;
  stock: number;
}

export class ProductSellerDto {
  id: string;
  full_name: string;
  avatar_url?: string | null;
  address?: string | null;
}

export class ProductPromotionDto {
  id: string;
  plan: string;
  starts_at?: Date | null;
  ends_at?: Date | null;
  priority: number;
}

export class ProductCategoryDto {
  id: string;
  title: string;
  icon?: string;
}

export class BrandDto {
  id: string;
  title: string;
  image_url?: string;
}
