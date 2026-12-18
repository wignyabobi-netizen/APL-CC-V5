import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Server,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext';
import {
  ConnectionStatusDot,
  ConnectionVisualStatus,
} from '../ui/ConnectionStatusDot';
import { Modal } from '../ui/Modal';
import { MotionButton } from '../ui/MotionButton';
import { EASE_SETTLE, MOTION_DURATION } from '../ui/motionSystem';

export const FreeLlmApiModal: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();
  const {
    t,
    settings,
    providerCompatibility,
    providerCheckState,
    providerEvaluationMessage,
    freeLlmModalOpen,
    setFreeLlmModalOpen,
    saveFreeLlmConfig,
    evaluateFreeLlmApi,
  } = useStudio();

  const [urlInput, setUrlInput] = useState(settings.freeLlmApiUrl);
  const [apiKeyInput, setApiKeyInput] = useState(settings.freeLlmApiKey);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    if (freeLlmModalOpen) {
      setUrlInput(settings.freeLlmApiUrl);
      setApiKeyInput(settings.freeLlmApiKey);
      setShowKey(false);
    }
  }, [freeLlmModalOpen, settings.freeLlmApiKey, settings.freeLlmApiUrl]);

  const effectiveIsEmpty = !apiKeyInput.trim();
  const displayStatusLabel = effectiveIsEmpty
    ? t.freeLlmModal.statusUnconfigured
    : providerCompatibility === 'compatible'
      ? t.freeLlmModal.statusCompatible
      : providerCompatibility === 'openai-incompatible'
        ? t.freeLlmModal.statusOpenAi
        : providerCompatibility === 'unreachable'
          ? t.freeLlmModal.statusUnreachable
          : t.freeLlmModal.statusConfiguredUntested;

  const displayDotStatus: ConnectionVisualStatus = effectiveIsEmpty
    ? 'unconfigured'
    : providerCompatibility === 'compatible'
      ? 'connected'
      : providerCompatibility === 'openai-incompatible' ||
          providerCompatibility === 'unreachable'
        ? 'disconnected'
        : 'configured';

  const handleSaveOnly = (e: React.FormEvent) => {
    e.preventDefault();
    saveFreeLlmConfig(urlInput, apiKeyInput);
    setFreeLlmModalOpen(false);
  };

  const handleSaveAndEvaluate = async () => {
    saveFreeLlmConfig(urlInput, apiKeyInput);
    await evaluateFreeLlmApi(urlInput, apiKeyInput);
  };

  return (
    <Modal
      isOpen={freeLlmModalOpen}
      onClose={() => setFreeLlmModalOpen(false)}
      title={t.freeLlmModal.title}
      subtitle={t.freeLlmModal.subtitle}
      footer={
        <>
          <MotionButton
            type="button"
            variant="ghost"
            onClick={() => setFreeLlmModalOpen(false)}
          >
            {t.common.close}
          </MotionButton>
          <MotionButton
            type="button"
            variant="teal"
            asyncState={providerCheckState}
            idleLabel={t.freeLlmModal.testCompat}
            loadingLabel={t.freeLlmModal.testing}
            successLabel={t.freeLlmModal.compatibleBadge}
            errorLabel={t.freeLlmModal.incompatibleBadge}
            onClick={handleSaveAndEvaluate}
          >
            {t.freeLlmModal.testCompat}
          </MotionButton>
          <MotionButton
            type="submit"
            form="freellmapi-config-form"
            variant="primary"
          >
            {t.common.save}
          </MotionButton>
        </>
      }
    >
      <form
        id="freellmapi-config-form"
        onSubmit={handleSaveOnly}
        className="space-y-4"
      >
        <div className="flex items-center justify-between px-3 py-2 rounded-md bg-[#0B0B0D] border border-[#262630]">
          <span className="text-[11px] text-[#9C9CA8]">
            {t.freeLlmModal.gatewayCompatLabel}
          </span>
          <span className="inline-flex items-center gap-2 text-xs font-medium text-[#F2F2F5]">
            <ConnectionStatusDot status={displayDotStatus} />
            <span>{displayStatusLabel}</span>
          </span>
        </div>

        <AnimatePresence>
          {providerEvaluationMessage && (
            <motion.div
              initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{
                duration: prefersReducedMotion ? 0.01 : MOTION_DURATION.fast,
                ease: EASE_SETTLE,
              }}
              className={`rounded-md px-3 py-2 flex items-start gap-2 text-[11px] border ${
                providerCompatibility === 'compatible'
                  ? 'bg-[#20B8A8]/10 border-[#20B8A8]/40 text-[#5CE0D2]'
                  : 'bg-[#241313] border-[#6E2727] text-[#FCA5A5]'
              }`}
            >
              {providerCompatibility === 'compatible' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#20B8A8] shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 text-[#F87171] shrink-0 mt-0.5" />
              )}
              <span>{providerEvaluationMessage}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <div>
          <label
            htmlFor="freellm-url-input"
            className="block text-[11px] font-medium text-[#9C9CA8] mb-1.5"
          >
            {t.freeLlmModal.urlLabel}
          </label>
          <div className="relative">
            <Server className="w-3.5 h-3.5 text-[#6E6E7C] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="freellm-url-input"
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://127.0.0.1:31415/v1"
              className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md pl-9 pr-3 py-2 text-xs font-mono text-[#F2F2F5] placeholder-[#6E6E7C] focus:outline-none focus:border-[#FF7A1A]"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="freellm-key-input"
            className="block text-[11px] font-medium text-[#9C9CA8] mb-1.5"
          >
            {t.freeLlmModal.keyLabel}
          </label>
          <div className="relative">
            <KeyRound className="w-3.5 h-3.5 text-[#6E6E7C] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="freellm-key-input"
              type={showKey ? 'text' : 'password'}
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={t.freeLlmModal.keyPlaceholder}
              autoComplete="off"
              className="w-full bg-[#0B0B0D] border border-[#262630] rounded-md pl-9 pr-9 py-2 text-xs font-mono text-[#F2F2F5] placeholder-[#6E6E7C] focus:outline-none focus:border-[#FF7A1A]"
            />
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
              onClick={() => setShowKey((v) => !v)}
              aria-label={
                showKey ? t.freeLlmModal.hideKey : t.freeLlmModal.showKey
              }
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E6E7C] hover:text-[#F2F2F5] transition-colors cursor-pointer"
            >
              {showKey ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
            </motion.button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
