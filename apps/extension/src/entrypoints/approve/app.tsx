import { mount } from '../../ui/mount'
import { ApprovalApp } from '../../ui/pages/approve/approval-app'

const query = new URLSearchParams(location.search)

mount(
  <ApprovalApp
    requestId={query.get('request') ?? ''}
    origin={query.get('origin') ?? ''}
    initialKind={query.get('kind')}
  />,
)
