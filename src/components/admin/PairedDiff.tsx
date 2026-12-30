import { LexicalDiffComponent } from '@payloadcms/richtext-lexical/rsc'
import { PairedTextDiff } from './PairedTextDiff'

type Label = string | Record<string, string> | undefined
type Props = { field: { type: string; label?: Label }; i18n: { language: string }; comparisonValue: unknown; versionValue: unknown; locale?: string; nestingLevel?: number } & Record<string, unknown>

// The form names the two columns "Title — Chinese" and "Title — English". The compare page puts the language
// in front of the name already, so it uses the plain name.
const plain = (label: Label, language: string): string => {
  const text = typeof label === 'object' ? label[language] ?? Object.values(label)[0] ?? '' : label ?? ''
  return text.replace(/\s—\s(Chinese|English|中文|英文)$/, '')
}

export async function PairedDiff(props: Props) {
  const label = plain(props.field.label, props.i18n.language)
  if (props.field.type === 'richText') {
    const diff = LexicalDiffComponent as unknown as (args: unknown) => Promise<React.ReactNode>
    return diff({ ...props, field: { ...props.field, label } })
  }
  return <PairedTextDiff comparisonValue={props.comparisonValue} versionValue={props.versionValue} label={label} locale={props.locale} nestingLevel={props.nestingLevel} />
}
