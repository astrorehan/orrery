// A page that breaks says so, instead of leaving the site blank. It also catches
// a page whose file a newer version of the site has replaced.

import { Component, type ReactNode } from 'react'

export class Guard extends Component<{ children: ReactNode }, { broke: boolean }> {
  state = { broke: false }
  static getDerivedStateFromError = () => ({ broke: true })
  render() {
    if (!this.state.broke) return this.props.children
    return (
      <main id="main" className="page missing" tabIndex={-1}>
        <h1>Oops</h1>
        <p>This page broke. What is on the ledger is safe.</p>
        <button type="button" className="glass-button lm-rim" onClick={() => window.location.reload()}>Load it again</button>
      </main>
    )
  }
}
