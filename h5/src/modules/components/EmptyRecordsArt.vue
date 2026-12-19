<template>
  <!-- 原创 SVG：空态插画（票据 + 放大镜 + 云丘小树，粉蓝渐变；参考截图构图与色调，非第三方素材） -->
  <svg class="wv-empty-art" viewBox="0 0 140 104" width="140" height="104" aria-hidden="true">
    <defs>
      <linearGradient id="wvPaper" x1="52" y1="24" x2="92" y2="92" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#cbdbfb" />
        <stop offset="1" stop-color="#a6c1f7" />
      </linearGradient>
      <linearGradient id="wvPaperEdge" x1="46" y1="30" x2="58" y2="92" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#b9d0fa" />
        <stop offset="1" stop-color="#94b4f2" />
      </linearGradient>
      <linearGradient id="wvHill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#dfe9fc" />
        <stop offset="1" stop-color="#edf3fe" />
      </linearGradient>
      <linearGradient id="wvHill2" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#e6effd" />
        <stop offset="1" stop-color="#f2f7ff" />
      </linearGradient>
    </defs>
    <!-- 地面椭圆阴影 -->
    <ellipse cx="70" cy="96" rx="62" ry="7.5" fill="#e2ebfb" opacity="0.85" />
    <!-- 左侧小云丘 + 草 -->
    <path d="M4 95c1-10 9-17 20-17 8 0 14 4 17 10 2-1 5-2 8-2 7 0 12 4 14 9Z" fill="url(#wvHill)" />
    <path d="M13 86v-9M18 86v-6M8 86v-6M22 87v-4" stroke="#d7e3fb" stroke-width="2" stroke-linecap="round" />
    <!-- 右侧云丘 + 小树（高出票据） -->
    <path d="M80 70c2-9 9-14 17-14 4-17 17-29 32-29 17 0 30 12 33 27 5 2 8 6 9 10 1 2 2 4 2 6Z" fill="url(#wvHill2)" />
    <ellipse cx="116" cy="19" rx="7" ry="14" fill="#dbe7fc" />
    <rect x="114" y="31" width="4" height="17" rx="2" fill="#d0defa" />
    <ellipse cx="108" cy="36" rx="5" ry="9" fill="#e3ecfd" />
    <!-- 票据主体 -->
    <rect x="46" y="30" width="48" height="62" rx="6" fill="url(#wvPaper)" />
    <rect x="46" y="30" width="9" height="62" rx="4.5" fill="url(#wvPaperEdge)" opacity="0.9" />
    <!-- 顶部装订夹 -->
    <rect x="57" y="25" width="26" height="10" rx="5" fill="#8fb0f2" />
    <rect x="61" y="22" width="18" height="7" rx="3.5" fill="#a3c0f5" />
    <!-- 内容点与文本行 -->
    <circle cx="64" cy="52" r="2.5" fill="#ffffff" opacity="0.95" />
    <circle cx="75" cy="52" r="2.5" fill="#ffffff" opacity="0.95" />
    <circle cx="86" cy="52" r="2.5" fill="#ffffff" opacity="0.95" />
    <rect x="58" y="63" width="31" height="3" rx="1.5" fill="#ffffff" opacity="0.55" />
    <rect x="58" y="71" width="23" height="3" rx="1.5" fill="#ffffff" opacity="0.45" />
    <rect x="58" y="79" width="27" height="3" rx="1.5" fill="#ffffff" opacity="0.35" />
    <!-- 放大镜 -->
    <circle cx="99" cy="68" r="12" fill="#f3f7ff" fill-opacity="0.72" stroke="#6b98f2" stroke-width="3" />
    <path d="M108 77l10 10" stroke="#6b98f2" stroke-width="3.4" stroke-linecap="round" />
  </svg>
</template>
