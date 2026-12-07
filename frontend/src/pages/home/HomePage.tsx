/**
 * `/` — the Phase 1 landing placeholder.
 *
 * Ships the framing (DWS replaces the PyQt legacy app, browser first) and the two
 * links that matter today, so nobody has to guess a URL to reach the settings
 * screen.
 */
import { Link } from 'react-router-dom'

export function HomePage() {
  return (
    <main className="home">
      <h2>Phase 1 scaffold</h2>
      <p>
        The browser-first successor to the legacy Writingway 2 desktop app. The PyQt
        application in the repository root stays frozen; everything under{' '}
        <code>frontend/</code> is additive.
      </p>
      <p>
        Configure the DeepSeek key and model in{' '}
        <Link to="/settings/provider">provider settings</Link>.
      </p>
    </main>
  )
}
