import { mount } from '../../ui/mount'
import { PopupApp } from '../../ui/pages/popup/popup-app'
import { surface } from '../../ui/stores/surface'

surface.value = 'side-panel'
mount(<PopupApp />)
