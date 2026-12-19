import { createApp } from 'vue'
import App from './App.vue'

// 采集到的 CSSOM 全量规则（1275 条 / 4 表 / @font-face），仅本地化了 url()。
import './styles/captured.css'
// 组件作用域样式（真实 CSS chunk，[data-v-*] 选择器 + rem 单位），V13 CSSOM 落盘缺失的部分
import './styles/app-scoped.css'
// 重建工程自身的宿主约束（视口、基线重置），不参与视觉还原。
import './styles/app.css'

createApp(App).mount('#app')
