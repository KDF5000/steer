const stages = [
  { id: "prepare", name: "版本与环境准备", start: "14:02:03", end: "14:03:33", seconds: 90 },
  { id: "sdk", name: "SDK 端到端", start: "14:03:33", end: "14:23:33", seconds: 1200, methods: [
    "drive_empty_blob_long_open", "append_ordering", "conflict_rename_verify", "rename_recreate_oldname",
    "xattr_and_pool_traverse", "read_after_reopen", "exclusive_open", "parallel_append",
    "concurrent_reader", "rename_visibility", "stat_blob", "close_reopen_writer",
    "sync_visibility", "delete_after_close", "list_prefix", "writer_lease_recovery"
  ] },
  { id: "rpc", name: "Meta RPC 语义", start: "14:23:33", end: "14:25:21", seconds: 108, methods: [
    "SetXattr", "GetXattr", "ListAttach", "ListBlob", "OpenBlob", "CloseBlob", "RenameBlob", "DeleteBlob",
    "CreateBlob", "StatBlob", "RemoveXattr", "ListXattr", "GetBlobInfo", "ListPool", "AttachBlob", "DetachBlob"
  ] },
  { id: "oracle", name: "验收判定", start: "14:25:21", end: "14:25:45", seconds: 24 },
];

const cases = stages.flatMap(stage => (stage.methods ?? []).flatMap((name, index) =>
  Array.from({ length: 4 }, (_, variant) => {
    const pool = variant % 2 ? "public1" : "public";
    const sdk = stage.id === "sdk" ? (variant < 2 ? "SDK 1.5" : "SDK 2.0") : "";
    const protocol = stage.id === "rpc" ? (variant < 2 ? "MS2 直连" : "代理转发") : "";
    const failure = variant === 1 && index === 0
      ? (sdk ? "空 Blob 的 EOF 校验未使用配置的恢复预算。" : "切主期间请求超时，3 秒内未恢复。")
      : "";
    return {
      id: stage.id + "-" + index + "-" + variant, name, pool, sdk, protocol, stage: stage.id,
      status: failure ? "failed" : "passed", reason: failure,
      duration: sdk ? "20m 00s" : ((failure ? 3000 : 36 + index * 17 + variant * 9) + " ms"),
      logs: "logs/" + stage.id + "/" + variant + "/" + name + ".log",
    };
  })
)).sort((a, b) => Number(b.status === "failed") - Number(a.status === "failed"));

const diagnosis = "空 Blob 的 EOF 校验漏传恢复预算，切主期间第一次读取失败就结束。另有一次 SetXattr 在 3 秒恢复窗口内未成功，需要结合 MS2 日志定位。";
