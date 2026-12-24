import {
  REST_DELETE, REST_GET, REST_OPTIONS, REST_PATCH, REST_POST, REST_PUT,
} from '@payloadcms/next/routes'
import config from '../../../../payload.config'
import { rejectUnversionedRestore } from '../../../../lib/payload/unversioned-restore'

export const GET = REST_GET(config)
export const DELETE = REST_DELETE(config)
export const OPTIONS = REST_OPTIONS(config)
export const PATCH = REST_PATCH(config)
export const PUT = REST_PUT(config)
export const POST = rejectUnversionedRestore(REST_POST(config), config)
