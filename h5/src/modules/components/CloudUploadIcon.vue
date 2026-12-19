<template>
  <!-- 原创 SVG：蓝色渐变云上传图标（参考截图位置/尺寸/配色；非第三方素材） -->
  <svg class="wv-cloud" viewBox="0 0 70 50" width="70" height="50" aria-hidden="true">
    <defs>
      <linearGradient id="wvCloudGrad" x1="16" y1="2" x2="54" y2="48" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#5c9af6" />
        <stop offset="1" stop-color="#6fd0fc" />
      </linearGradient>
    </defs>
    <g fill="url(#wvCloudGrad)">
      <circle cx="35" cy="20" r="18" />
      <circle cx="14" cy="33" r="13" />
      <circle cx="55" cy="32" r="14" />
      <rect x="6" y="27" width="58" height="21" rx="9" />
    </g>
    <path d="M35 12 20 28h8v14h14V28h8L35 12Z" fill="#ffffff" />
  </svg>
</template>
