<!--
  由 tools/build_h5.py 从 live_capture 证据机械生成，请勿手改。
  证据等级：机械恢复（节点层级/class/文本/资源引用 1:1 来自运行时 DOM 快照）。
  重新生成：python tools/build_h5.py
-->
<template>
<div data-eid="b0" class="real-container">
  <div data-eid="b1" data-v-42463c8c="" id="page-audition" class="page-audition content">
    <ArticleHeader />
    <ArticleContent />
    <!-- 面板宿主：emotion/pitch/speed/voice 的采集插入位置（index 2 of 4） -->
    <slot />
    <ArticleBottom />
    <div data-eid="b164" data-v-42463c8c="" class="height: 1px; width: 100%;position:absolute; bottom: 0"></div>
  </div>
</div>
</template>

<script setup>
import ArticleHeader from './ArticleHeader.vue'
import ArticleContent from './ArticleContent.vue'
import ArticleBottom from './ArticleBottom.vue'
</script>
