import { requireAdminContext } from "@/lib/auth/dal";
import { createAdminClient } from "@/lib/supabase/admin";
import Link from "next/link";
import { PageHeader } from "../../_components/PageHeader";
import { formatDateTime } from "../../_components/format";

export default async function SuggestionsPage() {
  await requireAdminContext();
  const { data, error } = await createAdminClient().rpc("list_customer_suggestions");
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <PageHeader title="Customer suggestions" description="The 200 most recent ideas shared by customers." />
      {error ? <p className="text-sm text-danger">Suggestions could not be loaded. Please try again.</p> : !data?.length ? <p className="rounded-card border border-border bg-surface-raised p-6 text-sm text-ink-muted">No suggestions yet.</p> : (
        <ul className="space-y-3">
          {data.map((suggestion) => (
            <li key={suggestion.id} className="rounded-card border border-border bg-surface-raised p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                <Link className="font-medium text-brand-600 hover:underline" href={`/admin/customers/${suggestion.customer_id}`}>View customer</Link>
                <time dateTime={suggestion.created_at}>{formatDateTime(suggestion.created_at)}</time>
              </div>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{suggestion.message}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
