// Plain CSS for the error pages that bring their own document (global-error and the server-rendered 500/429).
export const errorCss = `
*{box-sizing:border-box}
body{margin:0;background:#ddddd5;color:#111;font:16px/1.5 Inter,Arial,"PingFang SC",sans-serif;min-height:100svh;display:flex;flex-direction:column}
main{width:100%;max-width:42rem;margin-inline:auto;padding:clamp(1rem,3.125vw,4rem);flex:1 0 auto}
.wordmark{display:inline-block;font-size:clamp(1.6rem,3.9vw,5rem);font-weight:750;letter-spacing:-.025em;line-height:.98;text-decoration:none;color:inherit}
section{padding-block:clamp(2rem,8vw,6rem)}
h1{margin:0 0 1rem;font-size:clamp(2rem,5vw,4rem);font-weight:750;letter-spacing:-.025em;line-height:1.05;overflow-wrap:anywhere}
p{margin:0 0 1.5rem;max-width:36rem;overflow-wrap:anywhere}
.actions{display:flex;flex-wrap:wrap;gap:.75rem 1.5rem;align-items:center}
button,.button{display:inline-block;font:inherit;color:#111;background:transparent;border:1px solid #111;padding:.5rem 1.25rem;cursor:pointer;text-decoration:none}
button:hover,.button:hover{background:#111;color:#ddddd5}
a{color:inherit}
:focus-visible{outline:2px solid #174f99;outline-offset:4px}
.reference{margin-top:2rem;color:#54544e;font-size:.875rem}
.site-footer{width:100%;padding:1rem clamp(1rem,3.125vw,4rem) 1.5rem;font:400 .875rem/1.4286 "PingFang SC",Inter,Arial,sans-serif;color:#101010}
.site-footer-inner{width:100%;max-width:890px;margin-inline:auto;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.25rem 1.5rem}
.site-footer-copyright,.site-footer-link{display:inline-flex;align-items:center;min-height:2.75rem;color:inherit;text-decoration:none}
.site-footer-link:hover{text-decoration:underline;text-underline-offset:.25em}
.site-footer-gongan{gap:.25rem}
.site-footer-badge{display:block;width:1.75rem;height:1.875rem;flex:none;object-fit:contain}
@media (max-width:760px){.site-footer-inner{justify-content:center;text-align:center;gap:0 1.25rem}.site-footer-badge{width:1.375rem;height:1.5rem}}
`
