import '../../ui/styles/app.css'
import { startPage } from '../../ui/page-start'
import { askForApprovalView } from '../../ui/pages/approve/early-view'
import { moveBesideToolbar } from '../../ui/pages/approve/window-position'

const requestId = new URLSearchParams(location.search).get('request') ?? ''

startPage(false, false)
askForApprovalView(requestId)
// Start positioning the window beside the toolbar while the approval UI loads.
moveBesideToolbar().catch(() => undefined)
import('./app')
