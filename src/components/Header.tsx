import logo from '@/assets/semantechsLogo.jpeg'
import './Header.css'

/** Opens the guide in its own window, as turtle-editor-viewer's help button does. */
export function openGuide(section = ''): void {
  window.open('./user-guide.html' + section, 'RelFinderGuide', 'width=1000,height=800,scrollbars=yes')
}

export default function Header() {
  return (
    <header className="app-header">
      <div className="logo-area">
        {/* A new tab, so following the emblem never throws away a graph that took a while to find. */}
        <a className="brand" href="https://semantechs.co.uk" target="_blank" rel="noopener" title="Semantechs home page (opens in a new tab)">
          <img src={logo} alt="Semantechs" className="app-logo" />
          <h1>Semantechs</h1>
        </a>
        <span className="header-title">RelFinder · relationships between resources</span>
      </div>
      <span className="header-content">
        <span className="header-engine" title="Local queries run in HOLOS, the triplestore in SemOps System, compiled to WebAssembly (semops-wasm)">
          SPARQL by HOLOS (WebAssembly)
        </span>
        <button className="help-button" onClick={() => openGuide()} title="How to use RelFinder" aria-label="How to use RelFinder">
          ?
        </button>
      </span>
    </header>
  )
}
