import type { MealCategoryPreset } from "@kiakia/domain";
import type { VendorCardVendor } from "@/app/(customer)/home/_components/VendorCard";
import type { HomeBrowseFilterParams } from "./home-browse-filter-params";

export interface PublicHomeBrowseDish {
  readonly id: string;
  readonly name: string;
  readonly image_url: string | null;
  readonly vendor_id: string;
}

export interface HomeBrowseFilterCoverage {
  /** Every matching vendor was fetched, before any client display slicing. */
  readonly vendorsComplete: boolean;
  /** Every search/category candidate source was fully paged. */
  readonly candidateSetComplete: boolean;
  /** Every matching dish row for the applied query was fetched and returned. */
  readonly dishesComplete: boolean;
}

export interface PublicHomeBrowseFilterData {
  readonly vendors: VendorCardVendor[];
  readonly dishes: PublicHomeBrowseDish[];
  readonly matchedCategories: readonly MealCategoryPreset[];
  readonly applied: HomeBrowseFilterParams;
  readonly coverage: HomeBrowseFilterCoverage;
}

export interface HomeBrowseCoverageInputs {
  candidateSourcesComplete: boolean;
  vendorReadComplete: boolean;
  vendorResultsTruncated: boolean;
  dishSourcesComplete: boolean;
  dishResultsTruncated: boolean;
}

export function getHomeBrowseCoverage(input: HomeBrowseCoverageInputs): HomeBrowseFilterCoverage {
  return {
    candidateSetComplete: input.candidateSourcesComplete,
    vendorsComplete:
      input.candidateSourcesComplete && input.vendorReadComplete && !input.vendorResultsTruncated,
    dishesComplete: input.dishSourcesComplete && !input.dishResultsTruncated,
  };
}
