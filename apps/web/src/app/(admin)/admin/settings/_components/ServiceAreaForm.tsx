import { setServiceAreaActiveAction } from "@/app/actions/admin-settings";
import { Select } from "@kiakia/ui";
import { AdminActionForm } from "../../../_components/AdminActionForm";
import { Field } from "../../../_components/Field";

export function ServiceAreaForm({ area }: { area: { id: string; isActive: boolean } }) {
  return (
    <AdminActionForm
      action={setServiceAreaActiveAction}
      submitLabel="Save area status"
      reason={{}}
      confirmLabel="I understand that switching an area off stops new orders there."
    >
      <input type="hidden" name="serviceAreaId" value={area.id} />
      <Field label="Taking orders" htmlFor={`isActive-${area.id}`}>
        <Select id={`isActive-${area.id}`} name="isActive" defaultValue={String(area.isActive)}>
          <option value="true">Yes, active</option>
          <option value="false">No, switched off</option>
        </Select>
      </Field>
    </AdminActionForm>
  );
}
