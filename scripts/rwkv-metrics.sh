#!/usr/bin/env bash
# 局域网 RWKV 推理引擎 token 吞吐采样。
#
# 用法：
#   ./scripts/rwkv-metrics.sh
#   RWKV_INTERVAL=10 ./scripts/rwkv-metrics.sh
#   RWKV_BASE_URL=http://rwkv260703:8104 RWKV_MODEL=rwkv7-g1n-13.3b ./scripts/rwkv-metrics.sh
#
# 统计口径：按 model_name 筛选并汇总所有匹配序列（含多 engine），
# input/output token/s = 对应 counter 增量 / 实际采样秒数。
set -euo pipefail

RWKV_BASE_URL="${RWKV_BASE_URL:-http://192.168.0.115:8104}"
RWKV_METRICS_URL="${RWKV_METRICS_URL:-${RWKV_BASE_URL}/metrics}"
RWKV_MODEL="${RWKV_MODEL:-}"
RWKV_INTERVAL="${RWKV_INTERVAL:-5}"

# 绕过本机 HTTP 代理，避免局域网地址被代理拦截；Clash 等代理的 NO_PROXY 常只含 127.0.0.1。
CURL_OPTS=(--fail --silent --show-error --location --connect-timeout 5 --max-time 30 --noproxy '*')

if [[ -z "$RWKV_MODEL" ]]; then
  RWKV_MODEL="$(curl "${CURL_OPTS[@]}" "${RWKV_BASE_URL}/v1/models" |
    awk 'match($0, /"id":"[^"]+"/) { print substr($0, RSTART + 6, RLENGTH - 7); exit }')"
fi
if [[ -z "$RWKV_MODEL" ]]; then
  echo "无法从 ${RWKV_BASE_URL}/v1/models 识别模型，请手动设置 RWKV_MODEL" >&2
  exit 1
fi

metrics_counts() {
  curl "${CURL_OPTS[@]}" "$RWKV_METRICS_URL" |
    awk -v model="$RWKV_MODEL" '
      /^#/ { next }
      {
        hit_input  = (index($1, "irwkv:prompt_tokens_total{") == 1     && index($0, "model_name=\"" model "\"") > 0)
        hit_output = (index($1, "irwkv:generation_tokens_total{") == 1 && index($0, "model_name=\"" model "\"") > 0)
        if (hit_input)     { input += $NF; seen_input++ }
        if (hit_output)    { output += $NF; seen_output++ }
      }
      END {
        if (seen_input == 0 || seen_output == 0) {
          printf "未找到模型 %s 的 token 计数器；请检查 RWKV_MODEL 与 RWKV_METRICS_URL\n", model > "/dev/stderr"
          exit 2
        }
        printf "%.0f %.0f\n", input, output
      }
    '
}

counts0="$(metrics_counts)"
time0="$(date +%s.%N)"
sleep "$RWKV_INTERVAL"
counts1="$(metrics_counts)"
time1="$(date +%s.%N)"

read -r input0 output0 <<< "$counts0"
read -r input1 output1 <<< "$counts1"

awk -v model="$RWKV_MODEL" \
  -v url="$RWKV_METRICS_URL" \
  -v input0="$input0" -v input1="$input1" \
  -v output0="$output0" -v output1="$output1" \
  -v time0="$time0" -v time1="$time1" \
  'BEGIN {
    elapsed = time1 - time0
    printf "model: %s\nurl: %s\nelapsed: %.3f s\n", model, url, elapsed
    printf "input: %.2f token/s (delta %.0f)\n", (input1 - input0) / elapsed, input1 - input0
    printf "output: %.2f token/s (delta %.0f)\n", (output1 - output0) / elapsed, output1 - output0
  }'

cat <<EOF
# PromQL 输入 token/s
# sum(rate(irwkv:prompt_tokens_total{model_name="$RWKV_MODEL"}[1m]))
# PromQL 输出 token/s
# sum(rate(irwkv:generation_tokens_total{model_name="$RWKV_MODEL"}[1m]))
EOF
