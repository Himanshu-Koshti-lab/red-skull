/**
 * Left rail: the Red Skull mark only. Namespaces are picked in the toolbar (NamespaceMenu); the signed-in user,
 * theme and sign-out are in the profile menu at the top right (UserMenu).
 */
export default function Sidebar() {
  return (
    <aside className="sidebar collapsed" aria-label="Red Skull">
      <div className="sb-brand">
        <img src="/favicon.svg" alt="Red Skull" width={26} height={26} title="Red Skull: Kubernetes console" />
      </div>
    </aside>
  )
}
