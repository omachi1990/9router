"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { getStatusVariant as getConnectionStatusVariant } from "@/shared/utils/connectionStatus";
import PropTypes from "prop-types";
import { Badge, Toggle, Tooltip } from "@/shared/components";
import { USAGE_APIKEY_PROVIDERS } from "@/shared/constants/providers";
import CooldownTimer from "./CooldownTimer";

export default function ConnectionRow({ connection, proxyPools, isOAuth, isFirst, isLast, onMoveUp, onMoveDown, onToggleActive, onUpdateProxy, onExport, onExportCockpit, onEdit, onDelete, oneByOneStatus = null, autoPing = null, reloginState = null, onGetLoginLink, onExchangeCallback, onCancelRelogin }) {
  const [showProxyDropdown, setShowProxyDropdown] = useState(false);
  const [updatingProxy, setUpdatingProxy] = useState(false);
  const proxyDropdownRef = useRef(null);
  const proxyBtnRef = useRef(null);
  const [proxyDropdownStyle, setProxyDropdownStyle] = useState(null);

  // Inline Quota state
  const [quota, setQuota] = useState(null);
  const [loadingQuota, setLoadingQuota] = useState(false);
  const [quotaError, setQuotaError] = useState(null);
  const [copiedLoginLink, setCopiedLoginLink] = useState(false);
  const [localCallbackUrl, setLocalCallbackUrl] = useState("");

  const isEligibleForQuota = isOAuth || (connection.authType === "oauth") || USAGE_APIKEY_PROVIDERS.includes(connection.provider);

  const fetchQuota = useCallback(async () => {
    if (!isEligibleForQuota || connection.isActive === false) return;
    setLoadingQuota(true);
    setQuotaError(null);
    try {
      const res = await fetch(`/api/usage/${connection.id}`);
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || res.statusText || "Failed to fetch quota");
      }
      const data = await res.json();
      
      if (data.message && !data.quotas) {
        setQuota({ message: data.message });
      } else if (data.quotas) {
        const quotasList = Object.entries(data.quotas).map(([name, q]) => ({
          name: q.displayName || name,
          used: q.used || 0,
          total: q.total || 0,
          unit: q.unit || "",
          resetAt: q.resetAt || null,
          remainingPercentage: q.remainingPercentage
        }));
        setQuota({ quotas: quotasList, plan: data.plan || null, message: data.message || null });
      } else {
        setQuota({ message: "No quota details returned." });
      }
    } catch (err) {
      setQuotaError(err.message);
    } finally {
      setLoadingQuota(false);
    }
  }, [connection.id, connection.provider, isEligibleForQuota, connection.isActive]);

  const proxyPoolMap = new Map((proxyPools || []).map((pool) => [pool.id, pool]));
  const boundProxyPoolId = connection.providerSpecificData?.proxyPoolId || null;
  const boundProxyPool = boundProxyPoolId ? proxyPoolMap.get(boundProxyPoolId) : null;
  const hasLegacyProxy = connection.providerSpecificData?.connectionProxyEnabled === true && !!connection.providerSpecificData?.connectionProxyUrl;
  const hasAnyProxy = !!boundProxyPoolId || hasLegacyProxy;
  const proxyDisplayText = boundProxyPool
    ? `Pool: ${boundProxyPool.name}`
    : boundProxyPoolId
      ? `Pool: ${boundProxyPoolId} (inactive/missing)`
      : hasLegacyProxy
        ? `Legacy: ${connection.providerSpecificData?.connectionProxyUrl}`
        : "";
  const autoPingTooltip = (() => {
    if (!autoPing) return "";
    const activeModes = [];
    if (autoPing.reactiveOn) activeModes.push("On reset");
    if (autoPing.scheduleOn) activeModes.push(`Scheduled (${autoPing.scheduleSummary || "active"})`);
    if (activeModes.length > 0) {
      return `Auto-ping active: ${activeModes.join(" + ")}. Click to configure.`;
    }
    return autoPing.provider === "codex"
      ? "Auto-starts the next 5h Codex window after reset or on schedule. Click to configure."
      : "Auto-starts a new window on quota reset or fixed schedule. Click to configure.";
  })();

  let maskedProxyUrl = "";
  if (boundProxyPool?.proxyUrl || connection.providerSpecificData?.connectionProxyUrl) {
    const rawProxyUrl = boundProxyPool?.proxyUrl || connection.providerSpecificData?.connectionProxyUrl;
    try {
      const parsed = new URL(rawProxyUrl);
      maskedProxyUrl = `${parsed.protocol}//${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`;
    } catch {
      maskedProxyUrl = rawProxyUrl;
    }
  }

  const noProxyText = boundProxyPool?.noProxy || connection.providerSpecificData?.connectionNoProxy || "";

  let proxyBadgeVariant = "default";
  if (boundProxyPool?.isActive === true) {
    proxyBadgeVariant = "success";
  } else if (boundProxyPoolId || hasLegacyProxy) {
    proxyBadgeVariant = "error";
  }

  // Render via portal + fixed positioning so ancestor overflow (scrollable
  // connections list) can't clip the dropdown
  const toggleProxyDropdown = () => {
    if (showProxyDropdown) {
      setShowProxyDropdown(false);
      return;
    }
    const rect = proxyBtnRef.current?.getBoundingClientRect();
    if (!rect) {
      setShowProxyDropdown(true);
      return;
    }
    const estimatedHeight = ((proxyPools?.length || 0) + 1) * 34 + 8;
    const spaceBelow = window.innerHeight - rect.bottom;
    const flipUp = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    setProxyDropdownStyle({
      position: "fixed",
      right: window.innerWidth - rect.right,
      ...(flipUp
        ? { bottom: window.innerHeight - rect.top + 4, maxHeight: Math.max(rect.top - 8, 120) }
        : { top: rect.bottom + 4, maxHeight: Math.max(spaceBelow - 8, 120) }),
    });
    setShowProxyDropdown(true);
  };

  // Close dropdown when clicking outside, scrolling, or resizing
  useEffect(() => {
    if (!showProxyDropdown) return;
    const handleClick = (e) => {
      if (
        proxyDropdownRef.current?.contains(e.target) ||
        proxyBtnRef.current?.contains(e.target)
      ) return;
      setShowProxyDropdown(false);
    };
    const close = () => setShowProxyDropdown(false);
    document.addEventListener("mousedown", handleClick);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [showProxyDropdown]);

  const handleSelectProxy = async (poolId) => {
    setUpdatingProxy(true);
    try {
      await onUpdateProxy(poolId === "__none__" ? null : poolId);
    } finally {
      setUpdatingProxy(false);
      setShowProxyDropdown(false);
    }
  };

  const rowAuthType = connection.authType || (isOAuth ? "oauth" : "apikey");
  const isOAuthConnection = rowAuthType === "oauth";
  const isCookieConnection = rowAuthType === "cookie";
  const isLeaseConnection = rowAuthType === "mcode-lease";
  const authIcon = isLeaseConnection ? "desktop_windows" : isCookieConnection ? "cookie" : isOAuthConnection ? "lock" : "key";
  const authLabel = isLeaseConnection ? "Desktop Lease" : isOAuthConnection ? "OAuth" : isCookieConnection ? "Cookie" : "API Key";
  const displayName = connection.name?.trim()
    || connection.email?.trim()
    || connection.displayName?.trim()
    || (isLeaseConnection ? "Desktop Lease" : isOAuthConnection ? "OAuth Account" : isCookieConnection ? "Cookie Account" : "API Key");
  const secondaryDisplayName = connection.name?.trim() && connection.email?.trim() && connection.name.trim() !== connection.email.trim()
    ? connection.email.trim()
    : connection.name?.trim() && connection.displayName?.trim() && connection.name.trim() !== connection.displayName.trim()
      ? connection.displayName.trim()
      : null;

  // Use useState + useEffect for impure Date.now() to avoid calling during render
  const [isCooldown, setIsCooldown] = useState(false);

  // Get earliest model lock timestamp (useEffect handles the Date.now() comparison)
  const modelLockUntil = Object.entries(connection)
    .filter(([k]) => k.startsWith("modelLock_"))
    .map(([, v]) => v)
    .filter(v => !!v)
    .sort()[0] || null;

  useEffect(() => {
    const checkCooldown = () => {
      const until = Object.entries(connection)
        .filter(([k]) => k.startsWith("modelLock_"))
        .map(([, v]) => v)
        .filter(v => v && new Date(v).getTime() > Date.now())
        .sort()[0] || null;
      setIsCooldown(!!until);
    };

    checkCooldown();
    const interval = modelLockUntil ? setInterval(checkCooldown, 1000) : null;
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [modelLockUntil]);

  // Determine effective status (override unavailable if cooldown expired)
  const effectiveStatus = (connection.testStatus === "unavailable" && !isCooldown)
    ? "active"  // Cooldown expired u2192 treat as active
    : connection.testStatus;

  useEffect(() => {
    if (isEligibleForQuota && connection.isActive !== false && effectiveStatus === "active") {
      fetchQuota();
    }
  }, [fetchQuota, effectiveStatus]);

  const getStatusVariant = () => getConnectionStatusVariant(connection.isActive, effectiveStatus);

  const getOneByOneVariant = () => {
    if (!oneByOneStatus) return "default";
    if (oneByOneStatus.state === "success") return "success";
    if (oneByOneStatus.state === "failed") return "error";
    if (oneByOneStatus.state === "testing") return "primary";
    return "default";
  };

  const getOneByOneLabel = () => {
    if (!oneByOneStatus) return null;
    if (oneByOneStatus.state === "queued") return "queued";
    if (oneByOneStatus.state === "testing") return "testing";
    if (oneByOneStatus.state === "success") return "success";
    if (oneByOneStatus.state === "failed") return oneByOneStatus.error ? `failed: ${oneByOneStatus.error}` : "failed";
    return null;
  };

  // Model results from test
  const modelResults = oneByOneStatus?.models || [];
  const workingModels = oneByOneStatus?.workingModels || [];
  const failedModels = oneByOneStatus?.failedModels || [];

  const actionCount = 2 + ((proxyPools || []).length > 0 ? 1 : 0) + (autoPing ? 1 : 0);

  return (
    <div className={`group relative flex min-w-0 flex-col gap-3 rounded-lg p-2 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02] sm:flex-row sm:items-center sm:justify-between ${connection.isActive === false ? "opacity-60" : ""}`}>
      <div className="flex min-w-0 flex-1 items-start gap-2 pr-12 sm:items-center sm:gap-3 sm:pr-0">
        {/* Priority arrows */}
        <div className="flex shrink-0 flex-col">
          <button
            onClick={onMoveUp}
            disabled={isFirst}
            className={`p-0.5 rounded ${isFirst ? "text-text-muted/30 cursor-not-allowed" : "hover:bg-sidebar text-text-muted hover:text-primary"}`}
          >
            <span className="material-symbols-outlined text-sm">keyboard_arrow_up</span>
          </button>
          <button
            onClick={onMoveDown}
            disabled={isLast}
            className={`p-0.5 rounded ${isLast ? "text-text-muted/30 cursor-not-allowed" : "hover:bg-sidebar text-text-muted hover:text-primary"}`}
          >
            <span className="material-symbols-outlined text-sm">keyboard_arrow_down</span>
          </button>
        </div>
        <span className="material-symbols-outlined shrink-0 text-base text-text-muted">
          {authIcon}
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">{displayName}</p>
          {secondaryDisplayName && (
            <p className="text-xs text-text-muted truncate">{secondaryDisplayName}</p>
          )}
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
            <Badge variant={getStatusVariant()} size="sm" dot>
              {connection.isActive === false ? "disabled" : (effectiveStatus || "Unknown")}
            </Badge>
            <Badge variant="default" size="sm">
              {authLabel}
            </Badge>
            {connection.providerSpecificData?.chatgptPlanType && (
              <Badge variant={
                connection.providerSpecificData.chatgptPlanType === "pro" ? "success" :
                connection.providerSpecificData.chatgptPlanType === "plus" ? "primary" :
                connection.providerSpecificData.chatgptPlanType === "team" ? "warning" :
                connection.providerSpecificData.chatgptPlanType === "free" ? "default" :
                "default"
              } size="sm">
                {connection.providerSpecificData.chatgptPlanType}
              </Badge>
            )}
            {connection.providerSpecificData?.quotaExhausted && (
              <Badge variant="warning" size="sm">
                Hết quota (chỉ free)
              </Badge>
            )}
            {(() => {
              const expiresAt = connection.expiresAt;
              if (!expiresAt) return null;
              const expiryDate = new Date(expiresAt);
              const now = new Date();
              const daysUntil = Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24));
              if (daysUntil < 0) {
                return <Badge variant="error" size="sm">Hết hạn</Badge>;
              } else if (daysUntil <= 7) {
                return <Badge variant="warning" size="sm">còn {daysUntil}ngày</Badge>;
              } else if (daysUntil <= 30) {
                return <Badge variant="default" size="sm">còn {daysUntil}ngày</Badge>;
              }
              return null;
            })()}
            {hasAnyProxy && (
              <Badge variant={proxyBadgeVariant} size="sm">
                Proxy
              </Badge>
            )}
            {isCooldown && connection.isActive !== false && <CooldownTimer until={modelLockUntil} />}
            {connection.lastError && connection.isActive !== false && (
              <span className="max-w-full truncate text-xs text-red-500 sm:max-w-[300px]" title={connection.lastError}>
                {connection.lastError}
              </span>
            )}
            <span className="text-xs text-text-muted">#{connection.priority}</span>
            {connection.globalPriority && (
              <span className="text-xs text-text-muted">Auto: {connection.globalPriority}</span>
            )}
            {getOneByOneLabel() && (
              <Badge variant={getOneByOneVariant()} size="sm">
                {getOneByOneLabel()}
              </Badge>
            )}
          </div>

          {/* Model Test Results */}
          {modelResults.length > 0 && (
            <div className="mt-2 flex flex-col gap-1 border-t border-black/[0.03] dark:border-white/[0.03] pt-2">
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-text-muted">Model test:</span>
                <span className="text-green-500">{workingModels.length} OK</span>
                {failedModels.length > 0 && (
                  <span className="text-red-500">{failedModels.length} Fail</span>
                )}
              </div>
              <div className="flex flex-col gap-1">
                {modelResults.map((m) => (
                  <div key={m.modelId} className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] ${
                        m.ok
                          ? "bg-green-500/10 text-green-600 dark:text-green-400"
                          : "bg-red-500/10 text-red-500"
                      }`}
                    >
                      <span className="material-symbols-outlined text-[10px]">
                        {m.ok ? "check_circle" : "cancel"}
                      </span>
                      {m.modelId}
                    </span>
                    {m.requiredPlan && (
                      <span className={`inline-flex items-center rounded px-1 py-0.5 text-[9px] font-medium ${
                        m.requiredPlan === "pro" ? "bg-purple-500/10 text-purple-600 dark:text-purple-400" :
                        m.requiredPlan === "plus" ? "bg-blue-500/10 text-blue-600 dark:text-blue-400" :
                        "bg-gray-500/10 text-gray-500"
                      }`}>
                        {m.requiredPlan}
                      </span>
                    )}
                    {!m.requiredPlan && (
                      <span className="inline-flex items-center rounded bg-green-500/10 px-1 py-0.5 text-[9px] font-medium text-green-600 dark:text-green-400">
                        free
                      </span>
                    )}
                    {m.error && (
                      <span className="text-[10px] text-red-500 break-all" title={m.error}>
                        {m.error}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          {hasAnyProxy && (
            <div className="mt-1 flex items-center gap-2 flex-wrap">
              <span className="max-w-full truncate text-[11px] text-text-muted sm:max-w-[420px]" title={proxyDisplayText}>
                {proxyDisplayText}
              </span>
              {maskedProxyUrl && (
                <code className="max-w-full truncate rounded bg-black/5 px-1 py-0.5 font-mono text-[10px] text-text-muted dark:bg-white/5 sm:max-w-[260px]">
                  {maskedProxyUrl}
                </code>
              )}
              {noProxyText && (
                <span className="max-w-full truncate text-[11px] text-text-muted sm:max-w-[320px]" title={noProxyText}>
                  no_proxy: {noProxyText}
                </span>
              )}
            </div>
          )}

          {/* Quota Section */}
          {isEligibleForQuota && connection.isActive !== false && (
            <div className="mt-2 flex flex-col gap-1 text-xs border-t border-black/[0.03] dark:border-white/[0.03] pt-2">
              {loadingQuota ? (
                <div className="flex items-center gap-1.5 text-text-muted">
                  <span className="material-symbols-outlined text-[14px] animate-spin">sync</span>
                  <span>Đang tải quota...</span>
                </div>
              ) : quotaError ? (
                <div className="flex items-center gap-1.5 text-red-500">
                  <span className="material-symbols-outlined text-[14px]">error</span>
                  <span>Lỗi tải quota: {quotaError}</span>
                  <button onClick={fetchQuota} className="text-[10px] underline hover:text-red-600 ml-1">Thử lại</button>
                </div>
              ) : quota ? (
                <div className="flex flex-col gap-1.5">
                  {quota.message && !quota.quotas?.length && (
                    <span className="text-text-muted italic">{quota.message}</span>
                  )}
                  {quota.quotas && quota.quotas.map((q) => {
                    const pct = q.total > 0 ? Math.min(100, Math.max(0, (q.used / q.total) * 100)) : 0;
                    const remainingPct = 100 - pct;
                    const isLow = remainingPct < 20;
                    const isMedium = remainingPct >= 20 && remainingPct < 50;
                    const barColor = isLow ? "bg-red-500" : isMedium ? "bg-yellow-500" : "bg-primary";
                    
                    return (
                      <div key={q.name} className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
                        <span className="font-medium text-text-main min-w-[100px] truncate" title={q.name}>{q.name}</span>
                        <div className="flex items-center gap-2 flex-1 max-w-[240px]">
                          <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                            <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }}></div>
                          </div>
                          <span className="text-[10px] text-text-muted shrink-0 min-w-[65px] text-right">
                            {q.used}/{q.total}{q.unit || ""}
                          </span>
                        </div>
                        {q.resetAt && (() => {
                          const resetDate = new Date(q.resetAt);
                          const now = new Date();
                          const diffMs = resetDate - now;
                          const diffHours = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60)));
                          const diffDays = Math.floor(diffHours / 24);
                          const remainHours = diffHours % 24;
                          let timeLeft = "";
                          if (diffDays > 0) timeLeft = `${diffDays}ngày ${remainHours}h`;
                          else if (diffHours > 0) timeLeft = `${diffHours}h`;
                          else timeLeft = "ngay bây giờ";
                          const isExpired = diffMs <= 0;
                          return (
                            <span className={`text-[10px] truncate ${isExpired ? "text-green-500 font-medium" : "text-text-muted"}`} title={resetDate.toLocaleString()}>
                              {isExpired ? "Sẵn sàng" : `còn ${timeLeft}`}
                            </span>
                          );
                        })()}
                      </div>
                    );
                  })}
                  {/* Refresh button */}
                  <div className="flex items-center gap-1 mt-0.5">
                    <button 
                      onClick={fetchQuota} 
                      className="flex items-center gap-0.5 text-[10px] text-text-muted hover:text-primary transition-colors"
                      title="Làm mới quota"
                    >
                      <span className="material-symbols-outlined text-[12px]">sync</span>
                      <span>Làm mới quota</span>
                    </button>
                  </div>
                </div>
              ) : (
                <button 
                  onClick={fetchQuota} 
                  className="flex items-center gap-1 text-[10px] text-primary hover:underline w-fit"
                >
                  <span className="material-symbols-outlined text-[12px]">query_stats</span>
                  <span>Check Quota</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="flex w-full items-center gap-2 sm:w-auto sm:justify-end">
        <div className={`grid flex-1 gap-1 sm:flex sm:flex-none ${actionCount === 4 ? "grid-cols-4" : actionCount === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
          {/* Proxy button with inline dropdown */}
          {(proxyPools || []).length > 0 && (
            <div>
              <button
                ref={proxyBtnRef}
                type="button"
                aria-expanded={showProxyDropdown}
                aria-haspopup="menu"
                aria-controls="row-proxy-menu"
                onClick={toggleProxyDropdown}
                className={`flex w-full flex-col items-center rounded px-1.5 py-1 transition-colors hover:bg-black/5 dark:hover:bg-white/5 ${hasAnyProxy ? "text-primary" : "text-text-muted hover:text-primary"}`}
                disabled={updatingProxy}
              >
                <span className="material-symbols-outlined text-[18px]">
                  {updatingProxy ? "progress_activity" : "lan"}
                </span>
                <span className="text-[10px] leading-tight whitespace-nowrap">Proxy</span>
              </button>
              {showProxyDropdown && createPortal(
                <div
                  ref={proxyDropdownRef}
                  style={proxyDropdownStyle}
                  id="row-proxy-menu"
                  role="menu"
                  className="z-50 max-w-[78vw] min-w-[160px] overflow-y-auto rounded-[16px] lg-menu p-1.5"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelectProxy("__none__")}
                    className={`w-full text-left px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/5 ${!boundProxyPoolId ? "text-primary font-medium" : "text-text-main"}`}
                  >
                    None
                  </button>
                  {(proxyPools || []).map((pool) => (
                    <button
                      key={pool.id}
                      onClick={() => handleSelectProxy(pool.id)}
                      className={`w-full text-left px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/5 ${boundProxyPoolId === pool.id ? "text-primary font-medium" : "text-text-main"}`}
                    >
                      {pool.name}
                    </button>
                  ))}
                </div>,
                document.body
              )}
            </div>
          )}
          {autoPing && (
            <Tooltip text={autoPingTooltip}>
              <button
                onClick={autoPing.onConfigure}
                className={`flex w-full flex-col items-center rounded px-1.5 py-1 transition-colors hover:bg-black/5 dark:hover:bg-white/5 ${autoPing.isActive ? "text-primary" : "text-text-muted hover:text-primary"}`}
              >
                <span className="material-symbols-outlined text-[18px]">bolt</span>
                <span className="text-[10px] leading-tight whitespace-nowrap">Auto-ping</span>
              </button>
            </Tooltip>
          )}
          <button onClick={onExport} className="flex flex-col items-center rounded px-2 py-1 text-text-muted hover:bg-black/5 hover:text-primary dark:hover:bg-white/5">
            <span className="material-symbols-outlined text-[18px]">file_download</span>
            <span className="text-[10px] leading-tight">Export</span>
          </button>
          <button onClick={onExportCockpit} className="flex flex-col items-center rounded px-2 py-1 text-text-muted hover:bg-black/5 hover:text-amber-500 dark:hover:bg-white/5">
            <span className="material-symbols-outlined text-[18px]">token</span>
            <span className="text-[10px] leading-tight">Cockpit</span>
          </button>
          <button onClick={onEdit} className="flex flex-col items-center rounded px-1.5 py-1 text-text-muted hover:bg-black/5 hover:text-primary dark:hover:bg-white/5">
            <span className="material-symbols-outlined text-[18px]">edit</span>
            <span className="text-[10px] leading-tight whitespace-nowrap">Edit</span>
          </button>
          <button onClick={onDelete} className="flex flex-col items-center rounded px-1.5 py-1 text-red-500 hover:bg-red-500/10">
            <span className="material-symbols-outlined text-[18px]">delete</span>
            <span className="text-[10px] leading-tight whitespace-nowrap">Delete</span>
          </button>
          {onGetLoginLink && (
            <button
              onClick={() => onGetLoginLink(connection)}
              disabled={reloginState?.loading}
              className="flex flex-col items-center rounded px-2 py-1 text-text-muted hover:bg-black/5 hover:text-amber-500 dark:hover:bg-white/5 disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[18px]">login</span>
              <span className="text-[10px] leading-tight">Login</span>
            </button>
          )}
        </div>
        <Toggle
          size="sm"
          checked={connection.isActive ?? true}
          onChange={onToggleActive}
          title={(connection.isActive ?? true) ? "Disable connection" : "Enable connection"}
          className="absolute right-2 top-3 sm:static"
        />
      </div>

      {/* Re-login Panel */}
      {reloginState && (
        <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          {reloginState.loading && !reloginState.authUrl && (
            <div className="flex items-center gap-2 text-xs text-text-muted">
              <span className="material-symbols-outlined text-[14px] animate-spin">sync</span>
              <span>Đang lấy link đăng nhập...</span>
            </div>
          )}
          {reloginState.error && (
            <div className="flex items-center gap-2 text-xs text-red-500">
              <span className="material-symbols-outlined text-[14px]">error</span>
              <span>{reloginState.error}</span>
              <button onClick={() => onCancelRelogin(connection.id)} className="underline hover:text-red-600 ml-1">Đóng</button>
            </div>
          )}
          {reloginState.authUrl && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="material-symbols-outlined text-[14px] text-amber-500">link</span>
                <span className="text-text-muted">Bước 1: Click link bên dưới để đăng nhập</span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={reloginState.authUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:underline break-all flex-1"
                >
                  {reloginState.authUrl.substring(0, 80)}...
                </a>
                <button
                  onClick={() => {
                    try {
                      const textarea = document.createElement("textarea");
                      textarea.value = reloginState.authUrl;
                      textarea.style.position = "fixed";
                      textarea.style.opacity = "0";
                      document.body.appendChild(textarea);
                      textarea.select();
                      document.execCommand("copy");
                      document.body.removeChild(textarea);
                      setCopiedLoginLink(true);
                      setTimeout(() => setCopiedLoginLink(false), 2000);
                    } catch {}
                  }}
                  className="shrink-0 rounded p-1 text-text-muted hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
                  title="Copy link đăng nhập"
                >
                  <span className="material-symbols-outlined text-[14px]">
                    {copiedLoginLink ? "check" : "content_copy"}
                  </span>
                </button>
              </div>
              <div className="flex items-center gap-2 text-xs mt-1">
                <span className="material-symbols-outlined text-[14px] text-amber-500">content_paste</span>
                <span className="text-text-muted">Bước 2: Copy URL callback từ trình duyệt và paste vào dưới</span>
              </div>
              <input
                type="text"
                value={localCallbackUrl}
                onChange={(e) => setLocalCallbackUrl(e.target.value)}
                placeholder="Paste URL callback vào đây..."
                className="w-full rounded border border-amber-500/30 bg-background px-2 py-1.5 text-xs focus:outline-none focus:border-primary"
              />
              <div className="flex gap-2 mt-1">
                <button
                  onClick={() => onExchangeCallback(connection, localCallbackUrl)}
                  disabled={!localCallbackUrl || reloginState.loading}
                  className="flex items-center gap-1 rounded bg-primary px-3 py-1.5 text-xs text-white hover:bg-primary/90 disabled:opacity-50"
                >
                  {reloginState.loading ? (
                    <>
                      <span className="material-symbols-outlined text-[12px] animate-spin">sync</span>
                      <span>Đang xử lý...</span>
                    </>
                  ) : (
                    <>
                      <span className="material-symbols-outlined text-[12px]">check</span>
                      <span>Xác nhận</span>
                    </>
                  )}
                </button>
                <button
                  onClick={() => { setLocalCallbackUrl(""); onCancelRelogin(connection.id); }}
                  className="rounded px-3 py-1.5 text-xs text-text-muted hover:bg-black/5 dark:hover:bg-white/5"
                >
                  Hủy
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

ConnectionRow.propTypes = {
  connection: PropTypes.shape({
    id: PropTypes.string,
    name: PropTypes.string,
    email: PropTypes.string,
    displayName: PropTypes.string,
    modelLockUntil: PropTypes.string,
    testStatus: PropTypes.string,
    isActive: PropTypes.bool,
    lastError: PropTypes.string,
    priority: PropTypes.number,
    globalPriority: PropTypes.number,
    expiresAt: PropTypes.string,
    providerSpecificData: PropTypes.shape({
      chatgptPlanType: PropTypes.string,
      chatgptAccountId: PropTypes.string,
      proxyPoolId: PropTypes.string,
      connectionProxyEnabled: PropTypes.bool,
      connectionProxyUrl: PropTypes.string,
      connectionNoProxy: PropTypes.string,
    }),
  }).isRequired,
  proxyPools: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    name: PropTypes.string,
    proxyUrl: PropTypes.string,
    noProxy: PropTypes.string,
    isActive: PropTypes.bool,
  })),
  isOAuth: PropTypes.bool.isRequired,
  isFirst: PropTypes.bool.isRequired,
  isLast: PropTypes.bool.isRequired,
  onMoveUp: PropTypes.func.isRequired,
  onMoveDown: PropTypes.func.isRequired,
  onToggleActive: PropTypes.func.isRequired,
  onUpdateProxy: PropTypes.func,
  onExport: PropTypes.func,
  onExportCockpit: PropTypes.func,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  reloginState: PropTypes.shape({
    loading: PropTypes.bool,
    error: PropTypes.string,
    authUrl: PropTypes.string,
    callbackUrl: PropTypes.string,
  }),
  onGetLoginLink: PropTypes.func,
  onExchangeCallback: PropTypes.func,
  onCancelRelogin: PropTypes.func,
  oneByOneStatus: PropTypes.shape({
    state: PropTypes.string,
    error: PropTypes.string,
  }),
  autoPing: PropTypes.shape({
    isActive: PropTypes.bool,
    provider: PropTypes.string,
    reactiveOn: PropTypes.bool,
    scheduleOn: PropTypes.bool,
    scheduleSummary: PropTypes.string,
    onConfigure: PropTypes.func,
  }),
};
