// Plain CSS for the error pages that bring their own document (global-error and the server-rendered 500).
export const errorCss = `
*{box-sizing:border-box}
body{margin:0;background:#ddddd5;color:#111;font:16px/1.5 Inter,Arial,"PingFang SC",sans-serif}
main{max-width:42rem;margin-inline:auto;padding:clamp(1rem,3.125vw,4rem)}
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
`
