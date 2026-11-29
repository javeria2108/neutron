import Link from 'next/link'
import { componentCatalog } from '@/domain/model/component-catalog'
import './landing.css'

export default function HomePage() {
  return <main className="landing">
    <header className="landing-nav"><Link href="/" className="landing-brand"><span aria-hidden="true" />Neutron</Link>
      <nav aria-label="Neutron"><a href="#landing-capabilities">Capabilities</a>
        <Link href="/studio?account=signin">Sign in</Link><Link className="landing-button" href="/studio">Open studio</Link></nav></header>
    <section className="landing-hero">
      <div>
        <p className="landing-kicker"><span aria-hidden="true" /> Architecture simulation studio</p>
        <h1>See what <em>breaks</em> before you build.</h1>
        <p>Describe a system, simulate an outage, and compare how your architecture handles it. Every run uses a fixed seed and gives you a trace to inspect.</p>
        <Link className="landing-button" href="/studio">Try the studio</Link>
        <p className="landing-note">Use the studio as a guest. Create an account to save projects across browsers.</p>
      </div>
      <figure className="landing-preview">
        <figcaption><span>Checkout under pressure</span><small>Example run</small></figcaption>
        <div className="landing-schematic">
          <div className="landing-flow" aria-label="Gateway calls Orders, which calls Database"><span>Gateway</span><i aria-hidden="true" /><span className="landing-fault">Orders</span><i aria-hidden="true" /><span>Database</span></div>
          <div className="landing-command"><span aria-hidden="true">✦</span> Take Orders down for 10 seconds</div>
        </div>
        <dl><div><dt>Baseline</dt><dd>600 / 600</dd></div><div><dt>10 s Orders outage</dt><dd>500 / 600</dd></div><div><dt>Repaired</dt><dd>600 / 600</dd></div></dl>
        <p>Successful requests under the same workload</p>
      </figure>
    </section>
    <section className="landing-capabilities" aria-labelledby="landing-capabilities">
      <h2 id="landing-capabilities">Build a design you can come back to.</h2>
      <div>
        <article><h3>Start without signing in</h3><p>Open the studio, run the checkout example, and save projects in this browser as a guest.</p></article>
        <article><h3>{componentCatalog.length} component types</h3><p>Build a design with up to 20 nodes, from gateways and caches to event streams, replicas, and schedulers.</p></article>
        <article><h3>Keep your design and history</h3><p>Save workflow edits and conversations locally, export them as JSON, or sign in to reopen account saves across browsers.</p></article>
        <article><h3>Edit and simulate offline</h3><p>Manual edits and simulation run in the browser. On supported Chrome, Gemini Nano can propose edits offline once the model is ready.</p></article>
      </div>
      <Link className="landing-button" href="/studio">Open Neutron</Link>
    </section>
    <section className="landing-details" aria-label="How Neutron works">
      <article><h2>Start with a prompt</h2><p>Generate a diagram with Gemini, then review its services, connections, and workflows before applying it.</p></article>
      <article><h2>Run a failure experiment</h2><p>Schedule an outage by naming a service. Compare the baseline, faulted run, and repair with matching traffic.</p></article>
      <article><h2>Inspect the evidence</h2><p>Replay requests through the graph and ask for an explanation tied to measured results and trace events.</p></article>
    </section>
    <footer className="landing-footer"><Link href="/" className="landing-brand"><span aria-hidden="true" />Neutron</Link>
      <Link href="/studio">Open studio</Link></footer>
  </main>
}
