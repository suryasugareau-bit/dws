import { describe, expect, it } from 'vitest'

import {
  DEFAULT_MAX_TOKENS,
  DEFAULT_PROVIDER_CONFIG,
  PROVIDER_MODEL_OPTIONS,
  ProviderConfigSchema,
  describeProviderConfig,
  maskApiKey,
  redactApiKey,
  validateProviderConfig,
  type ProviderConfig,
} from '../provider-config.types'

const LONG_KEY = 'sk-live-1234567890abcd'

const validConfig: ProviderConfig = { ...DEFAULT_PROVIDER_CONFIG, apiKey: LONG_KEY }

describe('DEFAULT_PROVIDER_CONFIG', () => {
  it('is an empty-key deepseek-flash draft pointed at the official endpoint', () => {
    expect(DEFAULT_PROVIDER_CONFIG.apiKey).toBe('')
    expect(DEFAULT_PROVIDER_CONFIG.baseUrl).toBe('https://api.deepseek.com/v1')
    expect(DEFAULT_PROVIDER_CONFIG.model).toBe('deepseek-flash')
    expect(DEFAULT_PROVIDER_CONFIG.temperature).toBe(1)
    expect(DEFAULT_PROVIDER_CONFIG.maxTokens).toBe(DEFAULT_MAX_TOKENS)
  })

  it('passes its own schema', () => {
    expect(ProviderConfigSchema.safeParse(DEFAULT_PROVIDER_CONFIG).success).toBe(true)
  })
})

describe('PROVIDER_MODEL_OPTIONS', () => {
  it('offers exactly the two canonical IDs', () => {
    expect(PROVIDER_MODEL_OPTIONS.map((option) => option.value)).toEqual([
      'deepseek-flash',
      'deepseek-v4-pro',
    ])
  })

  it('never mentions a legacy alias', () => {
    const rendered = JSON.stringify(PROVIDER_MODEL_OPTIONS)
    expect(rendered).not.toContain('deepseek-chat')
    expect(rendered).not.toContain('deepseek-reasoner')
  })
})

describe('ProviderConfigSchema', () => {
  it('accepts a valid config', () => {
    expect(ProviderConfigSchema.safeParse(validConfig).success).toBe(true)
  })

  it.each(['deepseek-chat', 'deepseek-reasoner', 'gpt-4o', ''])(
    'rejects the model %j',
    (model) => {
      expect(ProviderConfigSchema.safeParse({ ...validConfig, model }).success).toBe(false)
    },
  )

  it('rejects a relative base URL and a non-http protocol', () => {
    expect(ProviderConfigSchema.safeParse({ ...validConfig, baseUrl: 'api.deepseek.com' }).success).toBe(false)
    expect(ProviderConfigSchema.safeParse({ ...validConfig, baseUrl: '/v1' }).success).toBe(false)
  })

  it('rejects a temperature outside 0–2', () => {
    expect(ProviderConfigSchema.safeParse({ ...validConfig, temperature: -0.1 }).success).toBe(false)
    expect(ProviderConfigSchema.safeParse({ ...validConfig, temperature: 2.1 }).success).toBe(false)
    expect(ProviderConfigSchema.safeParse({ ...validConfig, temperature: 2 }).success).toBe(true)
  })

  it('rejects a non-positive or fractional maxTokens', () => {
    expect(ProviderConfigSchema.safeParse({ ...validConfig, maxTokens: 0 }).success).toBe(false)
    expect(ProviderConfigSchema.safeParse({ ...validConfig, maxTokens: 12.5 }).success).toBe(false)
  })
})

describe('validateProviderConfig', () => {
  it('reports a valid draft with no warnings when a key is present', () => {
    const validation = validateProviderConfig(validConfig)

    expect(validation.valid).toBe(true)
    expect(validation.errors).toEqual({})
    expect(validation.warnings).toEqual([])
  })

  it('warns — but does not block — when no key is stored yet', () => {
    const validation = validateProviderConfig({ ...validConfig, apiKey: '   ' })

    expect(validation.valid).toBe(true)
    expect(validation.warnings).toHaveLength(1)
    expect(validation.warnings[0]).toContain('No API key saved yet')
  })

  it('explains an unparsable base URL', () => {
    const validation = validateProviderConfig({ ...validConfig, baseUrl: 'not-a-url' })

    expect(validation.valid).toBe(false)
    expect(validation.errors.baseUrl).toContain('must be absolute')
  })

  it('explains a missing and a non-http base URL', () => {
    expect(validateProviderConfig({ ...validConfig, baseUrl: '  ' }).errors.baseUrl).toBe(
      'Base URL is required.',
    )
    expect(validateProviderConfig({ ...validConfig, baseUrl: 'ftp://x.test' }).errors.baseUrl).toContain(
      'http:// or https://',
    )
  })

  it('flags every out-of-range field at once', () => {
    const validation = validateProviderConfig({
      ...validConfig,
      temperature: 3,
      maxTokens: 393_217,
    })

    expect(validation.valid).toBe(false)
    expect(validation.errors.temperature).toBe('Temperature must be between 0 and 2.')
    expect(validation.errors.maxTokens).toContain('393216')
  })

  it('rejects a maxTokens below one', () => {
    const validation = validateProviderConfig({ ...validConfig, maxTokens: 0 })

    expect(validation.errors.maxTokens).toContain('between 1')
  })
})

describe('redactApiKey', () => {
  it('says so when there is no key', () => {
    expect(redactApiKey('')).toBe('(no key)')
    expect(redactApiKey('   ')).toBe('(no key)')
  })

  it('reveals nothing about a short value', () => {
    expect(redactApiKey('sk-12345')).toBe('••••')
  })

  it('keeps only the last four characters of a real key', () => {
    expect(redactApiKey(LONG_KEY)).toBe('••••abcd')
    expect(redactApiKey(`  ${LONG_KEY}  `)).toBe('••••abcd')
  })
})

describe('maskApiKey', () => {
  it('says so when there is no key', () => {
    expect(maskApiKey('')).toBe('(no key)')
    expect(maskApiKey('   ')).toBe('(no key)')
  })

  it('reveals nothing about a short value', () => {
    expect(maskApiKey('sk-12345')).toBe('sk-…')
  })

  it('keeps the sk- prefix and only the last four characters', () => {
    expect(maskApiKey(LONG_KEY)).toBe('sk-…abcd')
    expect(maskApiKey(`  ${LONG_KEY}  `)).toBe('sk-…abcd')
    expect(maskApiKey(LONG_KEY)).not.toContain('live')
  })
})

describe('describeProviderConfig', () => {
  it('never leaks the key', () => {
    const summary = describeProviderConfig(validConfig)
    const serialized = JSON.stringify(summary)

    expect(summary.apiKey).toBe('••••abcd')
    expect(serialized).not.toContain(LONG_KEY)
    expect(serialized).not.toContain('sk-live')
  })

  it('passes every other field through untouched', () => {
    expect(describeProviderConfig(validConfig)).toEqual({
      apiKey: '••••abcd',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-flash',
      temperature: 1,
      maxTokens: DEFAULT_MAX_TOKENS,
    })
  })
})
