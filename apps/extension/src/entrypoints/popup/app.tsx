import { mount } from '../../ui/mount'
import { PopupApp } from '../../ui/pages/popup/popup-app'
import { watchWindow } from '../../ui/stores/surface'

if (typeof requestIdleCallback === 'function') requestIdleCallback(() => watchWindow())
else watchWindow()
mount(<PopupApp />)
