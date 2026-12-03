// Which Nuvio profile the "For you" previews show: every profile MyShelf computed picks for.
import { useI18n } from '../i18n';
import { useRemembered } from '../memo';
import { setPreviewViewer, usePreviewViewer, viewerLabel, type ViewerOption } from '../viewer';
import { FIELD_CONTROL, Field, FieldList } from './Field';
import { Select } from './Select';

export function ViewerPicker() {
  const { t } = useI18n();
  const { data } = useRemembered<ViewerOption[]>('/viewers');
  const chosen = usePreviewViewer();
  if (!data?.length) return null;
  const value = data.some((v) => v.id === chosen) ? chosen : (data.find((v) => v.preferred)?.id ?? data[0]!.id);
  return (
    <FieldList>
      <Field label={t('editor.preview_as')} hint={t('editor.preview_as_hint')}>
        <Select className={FIELD_CONTROL} value={value} onChange={setPreviewViewer}>
          {data.map((v) => <option key={v.id} value={v.id}>{viewerLabel(v)}</option>)}
        </Select>
      </Field>
    </FieldList>
  );
}
