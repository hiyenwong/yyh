'use client'

import { escapeDiffHTML, FieldDiffContainer, getHTMLDiffComponents, unescapeDiffHTML, useTranslation } from '@payloadcms/ui'

type Props = { comparisonValue: unknown; versionValue: unknown; label: string; locale?: string; nestingLevel?: number }

function formatted(value: unknown): string | undefined {
  if (typeof value === 'string') return escapeDiffHTML(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

// The text comparison Payload shows for a text, under the plain name of the field.
export function PairedTextDiff({ comparisonValue, versionValue, label, locale, nestingLevel }: Props) {
  const { i18n } = useTranslation()
  const [from, to] = [formatted(comparisonValue), formatted(versionValue)]
  const empty = '<span class="html-diff-no-value"><span>'
  const { From, To } = getHTMLDiffComponents({
    fromHTML: `<p>${from ?? empty}</p>`, toHTML: `<p>${to ?? empty}</p>`, postProcess: unescapeDiffHTML, tokenizeByCharacter: true,
  })
  return <FieldDiffContainer className="text-diff" From={From} To={To} i18n={i18n} label={{ label, locale }} nestingLevel={nestingLevel} />
}
