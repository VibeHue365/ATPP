export type ProviderCapability = "AODAI_RENTAL" | "PHOTOGRAPHY";

export type VerificationStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "UNDER_REVIEW"
  | "NEEDS_CHANGES"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED";

export type ProviderDocumentType =
  | "IDENTITY_CARD_FRONT"
  | "IDENTITY_CARD_BACK"
  | "PASSPORT"
  | "BUSINESS_LICENSE"
  | "TAX_REGISTRATION"
  | "SHOP_PHOTO_PROOF"
  | "STUDIO_PORTFOLIO_PROOF"
  | "PROFESSIONAL_CERTIFICATE";

export type DocumentUploadStatus =
  "PENDING_UPLOAD" | "UPLOADED" | "UPLOAD_FAILED" | "DELETED";

export type OcrStatus =
  | "NOT_STARTED"
  | "OCR_PROCESSING"
  | "OCR_PASSED"
  | "OCR_FAILED"
  | "OCR_LOW_CONFIDENCE"
  | "MISMATCH_DETECTED"
  | "NEEDS_MANUAL_REVIEW";

export type OcrExecutionStatus =
  "NOT_STARTED" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "TIMEOUT" | "SKIPPED";
export type OcrAssessment =
  | "PASSED"
  | "LOW_CONFIDENCE"
  | "MISMATCH"
  | "MANUAL_REVIEW"
  | "REUPLOAD_REQUIRED"
  | null;
export type OcrNextAction =
  | "WAIT_FOR_OCR"
  | "UPLOAD_AGAIN"
  | "READY_TO_SUBMIT"
  | "SUBMIT_WITH_MANUAL_REVIEW"
  | "RETRY_OCR";
export interface OcrV2Summary {
  executionStatus: OcrExecutionStatus;
  assessment: OcrAssessment;
  legacyStatus?: OcrStatus;
  operationId?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  warningCodes: string[];
  nextAction?: OcrNextAction;
}

export interface ProviderVerificationVersionSummary {
  versionNo: number;
  isCurrent: boolean;
  uploadStatus: DocumentUploadStatus;
  originalFileName?: string;
  mimeType?: string;
  size?: number;
  ocrStatus: OcrStatus;
  ocrConfidence?: number | null;
  ocr?: OcrV2Summary;
  extractedFields?: Record<string, unknown>;
  mismatchFlags?: string[];
  uploadedAt?: string | null;
  processedAt?: string | null;
}

export interface ProviderVerificationDocumentSummary {
  documentType: ProviderDocumentType;
  required: boolean;
  currentVersion?: number | null;
  current?: ProviderVerificationVersionSummary | null;
}

export interface ProviderBusinessProfile {
  businessName?: string;
  ownerName?: string;
  phone?: string;
  email?: string;
  address?: string;
  province?: string;
  description?: string;
  taxCode?: string;
  businessType?: string;
  avatar?: string;
}

export interface AodaiInfo {
  shopName?: string;
  rentalPolicy?: string;
  depositPolicy?: string;
  pickupAddress?: string;
  sizeSupport?: string;
}

export interface PhotographyInfo {
  studioName?: string;
  workingArea?: string;
  photographyStyles?: string[];
  portfolioUrls?: string[];
}

export interface ProviderVerificationDetail {
  verificationId: string;
  status: VerificationStatus;
  verificationType: string;
  verificationRevision?: number;
  requestedCapabilities: ProviderCapability[];
  existingCapabilities?: ProviderCapability[];
  businessProfile: ProviderBusinessProfile;
  aodaiInfo: AodaiInfo;
  photographyInfo: PhotographyInfo;
  consent: {
    accepted: boolean;
    version?: string | null;
    acceptedAt?: string | null;
  };
  requiredDocuments: ProviderDocumentType[];
  missingDocuments: ProviderDocumentType[];
  documents: ProviderVerificationDocumentSummary[];
  ocrWarnings: Array<Record<string, unknown>>;
  statusTimeline?: Array<{
    fromStatus?: string | null;
    toStatus: string;
    changedAt: string;
    reason?: string | null;
  }>;
  createdAt?: string;
  updatedAt?: string;
  submittedAt?: string | null;
  review?: {
    decision?: string | null;
    reason?: string | null;
    note?: string | null;
    reviewedAt?: string | null;
    changeRequests?: Array<{
      target:
        | 'IDENTITY_CARD_FRONT'
        | 'IDENTITY_CARD_BACK'
        | 'SHOP_PHOTO_PROOF'
        | 'STUDIO_PORTFOLIO_PROOF'
        | 'BUSINESS_PROFILE'
        | 'PORTFOLIO'
        | 'OTHER';
      action: 'REUPLOAD' | 'UPDATE_PROFILE' | 'PROVIDE_MORE_INFO';
      reasonCode: string;
      note?: string | null;
      documentVersionNo?: number | null;
      requestedRevision?: number | null;
    }>;
  };
}

export interface CreateProviderVerificationResponse {
  verificationId: string;
  status: VerificationStatus;
  verificationType?: string;
  requestedCapabilities: ProviderCapability[];
  requiredDocuments: ProviderDocumentType[];
}

export interface CapabilityUpgradeStatusResponse {
  providerStatus: string | null;
  activeCapabilities: ProviderCapability[];
  currentUpgrade: ProviderVerificationDetail | null;
  latestRejectedUpgrade: ProviderVerificationDetail | null;
}
