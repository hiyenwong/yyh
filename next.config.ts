import { withPayload } from '@payloadcms/next/withPayload'
import type { NextConfig } from 'next'

const config: NextConfig = {
  async redirects() {
    return [{ source: '/', destination: '/en', permanent: false }]
  },
}
export default withPayload(config)
