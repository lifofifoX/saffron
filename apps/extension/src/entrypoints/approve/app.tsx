import { mount } from '../../ui/mount'
import { ApprovalApp, preloadApprovalScreen } from '../../ui/pages/approve/approval-app'

const query = new URLSearchParams(location.search)
const initialKind = query.get('kind')

preloadApprovalScreen(initialKind)

mount(
  <ApprovalApp
    requestId={query.get('request') ?? ''}
    origin={query.get('origin') ?? ''}
    initialKind={initialKind}
    initialHint={query.get('hint')}
  />,
)
