/**
 * Mobile drawer toggle state for the persistent workspace sidebar.
 */
export const useSidebar = () => {
  const open = useState<boolean>('workspaceSidebarOpen', () => false)

  const openSidebar = () => { open.value = true }
  const closeSidebar = () => { open.value = false }
  const toggleSidebar = () => { open.value = !open.value }

  return {
    open,
    openSidebar,
    closeSidebar,
    toggleSidebar,
  }
}
