/**
 * Masked API-key input (Phase 1).
 *
 * Behaviours that matter here and nowhere else:
 *  - the value is `type="password"` unless the user explicitly reveals it, so a
 *    shoulder-surfer or a screen recording never catches the key;
 *  - `autoComplete="off"` / `spellCheck={false}` keep browsers and spell checkers
 *    from storing or transmitting it;
 *  - the standing warning tells the user where the key lives and that DWS never
 *    logs it — the redacted form is the only shape that may appear in a bug report.
 *
 * The component is stateless apart from the reveal toggle; the value itself is
 * owned by the form so `save()` / `clearApiKey()` stay in the hook.
 */
import { useId, useState } from 'react'

export interface ApiKeyFieldProps {
  value: string
  onChange: (value: string) => void
  /** Empties the key in the draft and in storage (the form wires this to the hook). */
  onClear: () => void
  error?: string
  disabled?: boolean
}

export function ApiKeyField({ value, onChange, onClear, error, disabled = false }: ApiKeyFieldProps) {
  const [revealed, setRevealed] = useState(false)
  const inputId = useId()
  const errorId = `${inputId}-error`
  const warningId = `${inputId}-warning`

  return (
    <div className="api-key-field">
      <label htmlFor={inputId}>DeepSeek API key</label>

      <div className="api-key-field__row">
        <input
          id={inputId}
          type={revealed ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="sk-…"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={disabled}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={error === undefined ? warningId : `${errorId} ${warningId}`}
        />

        <button
          type="button"
          onClick={() => setRevealed((previous) => !previous)}
          aria-pressed={revealed}
          disabled={disabled}
        >
          {revealed ? 'Hide' : 'Show'}
        </button>

        <button
          type="button"
          onClick={onClear}
          disabled={disabled || value.trim() === ''}
        >
          Clear key
        </button>
      </div>

      {error === undefined ? null : (
        <p id={errorId} className="api-key-field__error" role="alert">
          {error}
        </p>
      )}

      <p id={warningId} className="api-key-field__warning">
        Stored unencrypted in this browser only, and sent to nothing but the base URL
        above. DWS never writes the key to logs, console output or error reports — quote
        the redacted form instead, e.g. <code>••••1a2b</code>.
      </p>
    </div>
  )
}
