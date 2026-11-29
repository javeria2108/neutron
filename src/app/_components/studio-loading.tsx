import "./studio-loading.css";

export default function StudioLoading() {
  return <main className="studio-loading" aria-label="Loading architecture studio">
    <div role="status"><div className="neutron-orbit" aria-hidden="true"><i /><i /><b /></div>
      <strong>Neutron</strong><p>Loading architecture studio…</p></div>
  </main>;
}
