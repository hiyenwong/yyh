function required(input: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = input[name]?.trim()
  if (!value) throw new Error(`Missing required environment variable ${name}`)
  return value
}

export function parseEnv(input: Readonly<Record<string, string | undefined>>) {
  const APP_ENV = required(input, 'APP_ENV')
  if (APP_ENV !== 'development' && APP_ENV !== 'test' && APP_ENV !== 'production') {
    throw new Error('APP_ENV must be development, test, or production')
  }

  const CONTENT_SOURCE = required(input, 'CONTENT_SOURCE')
  if (CONTENT_SOURCE !== 'payload' && CONTENT_SOURCE !== 'fixture') {
    throw new Error('CONTENT_SOURCE must be payload or fixture')
  }
  if (APP_ENV === 'production' && CONTENT_SOURCE === 'fixture') {
    throw new Error('Fixture content is forbidden in production')
  }

  const DATABASE_URL = required(input, 'DATABASE_URL')
  if (!DATABASE_URL.startsWith('file:') || DATABASE_URL.length === 'file:'.length) {
    throw new Error('DATABASE_URL must be a SQLite file URL')
  }

  const MEDIA_DIR = required(input, 'MEDIA_DIR')
  return { APP_ENV, DATABASE_URL, MEDIA_DIR, CONTENT_SOURCE }
}

export function getEnv() {
  return parseEnv(process.env)
}
