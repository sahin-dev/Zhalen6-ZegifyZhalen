export class OrderResponseDto {
  id: string;
  user_id: string;
  status: string;
  total: number;
  delivery_fee: number;
  delivery_address?: string | null;
  items: unknown[];
  user?: {
    id: string;
    full_name: string;
    email: string;
    phone: string | null;
    avatar_url?: string | null;
    address?: string | null;
  };
  createdAt: Date;
  updatedAt: Date;
}

export class OrderStatsDto {
  pending_count: number;
  on_the_way_count: number;
  approved_count: number;
  rejected_count: number;
  completed_count: number;
  cancelled_count: number;
  total_count: number;
}
