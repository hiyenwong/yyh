import { NotFoundPage, RootPage, generatePageMetadata } from '@payloadcms/next/views'
import config from '../../../../payload.config'
import { importMap } from '../importMap'

type PageProps = Parameters<typeof RootPage>[0]
type RouteProps = Pick<PageProps, 'params' | 'searchParams'>

export function generateMetadata({ params, searchParams }: RouteProps) {
  return generatePageMetadata({ config, params, searchParams })
}

export default async function AdminPage(props: RouteProps) {
  const { segments } = await props.params
  if (segments?.[0] === 'create-first-user') {
    return NotFoundPage({ ...props, config, importMap })
  }
  return RootPage({ ...props, config, importMap })
}
