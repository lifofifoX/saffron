import { mount } from '../../ui/mount'
import { PopupApp } from '../../ui/pages/popup/popup-app'
import { watchWindow } from '../../ui/stores/surface'

mount(<PopupApp />)
watchWindow()
