export interface StoredCreatorLink {
  code: string;
  creatorToken: string;
  url?: string;
  createdAt?: string;
}

export interface PasswordAccessRequest {
  id: string;
  email: string | null;
  note: string | null;
  createdAt: string;
}

export interface LinkStats {
  code: string;
  url: string;
  status: "active" | "disabled" | "blocked" | "pending_review" | string;
  clicks: number;
  createdAt: string;
  expiresAt: string | null;
  hasPassword?: boolean;
  lastClickedAt: string | null;
  failedPasswordAttempts?: number;
  maxPasswordAttempts?: number;
  tooManyPasswordAttempts?: boolean;
  passwordRequestsCount?: number;
  passwordRequests?: PasswordAccessRequest[];
}
