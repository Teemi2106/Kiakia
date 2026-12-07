import type { DeliveryFeeSettings } from "@/lib/admin/settings";
import { Input } from "@kiakia/ui";
import { setDeliveryFeesAction } from "@/app/actions/admin-settings";
import { AdminActionForm } from "../../../_components/AdminActionForm";
import { Field } from "../../../_components/Field";
import { Fields, Section } from "../../../_components/Section";
import { money, nairaInputValue } from "../../../_components/format";

const FEE_FIELDS = [
  { name: "baseDeliveryFeeNaira", label: "Customer pays: base delivery fee", key: "baseDeliveryFeeKobo" },
  { name: "perKmFeeNaira", label: "Customer pays: fee per km", key: "perKmFeeKobo" },
  { name: "riderBaseFeeNaira", label: "Rider earns: base fee", key: "riderBaseFeeKobo" },
  { name: "riderPerKmFeeNaira", label: "Rider earns: fee per km", key: "riderPerKmFeeKobo" },
] as const;

export function DeliveryFeesSection({ fees, canEdit }: { fees: DeliveryFeeSettings | null; canEdit: boolean }) {
  return (
    <Section title="Delivery fees">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-ink-muted">
          These rates apply across all delivery areas. New customer orders use the updated delivery rates. Rider pay is calculated when a rider accepts, so changing it can affect orders still waiting for a rider. New areas use the same rates.
        </p>

        {fees === null ? (
          <p role="alert" className="text-sm text-danger">
            Delivery fee rates could not be loaded. The rest of the settings remain available; refresh this page or contact the technical team if this continues.
          </p>
        ) : canEdit ? (
          <AdminActionForm
            action={setDeliveryFeesAction}
            submitLabel="Save delivery fees"
            reason={{ required: true, label: "Why are you changing these fees?" }}
            confirmLabel="I confirm these rates apply across all areas and may affect orders not yet assigned to a rider."
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {FEE_FIELDS.map((field) => (
                <Field key={field.name} label={`${field.label} (naira)`} htmlFor={field.name}>
                  <Input
                    id={field.name}
                    name={field.name}
                    inputMode="decimal"
                    required
                    defaultValue={nairaInputValue(fees[field.key])}
                  />
                </Field>
              ))}
            </div>
          </AdminActionForm>
        ) : (
          <Fields items={FEE_FIELDS.map((field) => ({ label: field.label, value: money(fees[field.key]) }))} />
        )}
      </div>
    </Section>
  );
}
