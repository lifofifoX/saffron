import '../../ui/styles/app.css'
import { startPage } from '../../ui/page-start'
import { askForApprovalView } from '../../ui/pages/approve/early-view'
import { moveBesideToolbar } from '../../ui/pages/approve/window-position'

const requestId = new URLSearchParams(location.search).get('request') ?? ''

startPage(false, false)
askForApprovalView(requestId)
// Where the window sits is a convenience; moving it before the approval UI mounts keeps the move
// from resetting Approve's settle wait when the view loads quickly.
moveBesideToolbar().catch(() => undefined)
import('./app')
