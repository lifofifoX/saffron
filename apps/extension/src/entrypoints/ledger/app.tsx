import { mount } from '../../ui/mount'
import { PopupApp } from '../../ui/pages/popup/popup-app'
import { resetToStart, startOnNewWallet } from '../../ui/stores/start-screen'
import { surface } from '../../ui/stores/surface'
import { tabTask, takeTabTask } from '../../ui/stores/tab-page'

surface.value = 'tab'
tabTask.value = takeTabTask()

if (tabTask.value === 'create-wallet') startOnNewWallet()
else resetToStart()

mount(<PopupApp remembers={false} />)
