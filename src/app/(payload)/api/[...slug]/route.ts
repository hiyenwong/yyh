import {
  REST_DELETE, REST_GET, REST_OPTIONS, REST_PATCH, REST_POST, REST_PUT,
} from '@payloadcms/next/routes'
import config from '../../../../payload.config'

export const GET = REST_GET(config)
export const DELETE = REST_DELETE(config)
export const OPTIONS = REST_OPTIONS(config)
export const PATCH = REST_PATCH(config)
export const PUT = REST_PUT(config)

const post = REST_POST(config)

export async function POST(...args: Parameters<typeof post>) {
  const { slug } = await args[1].params
  if (slug?.[0] === 'users' && slug[1] === 'first-register') {
    return Response.json({ error: 'Not found' }, { status: 404 })
  }
  return post(...args)
}
