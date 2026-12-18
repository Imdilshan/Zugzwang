import { defineConfig } from 'prisma/config'
import { migrationUrl } from './src/common/config/config'

export default defineConfig({ datasource: { url: migrationUrl() } })
