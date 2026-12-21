package com.kfs.settings;

import com.kfs.settings.LlmSettingsVaultService.ConnectionProbeResult;
import com.kfs.settings.LlmSettingsVaultService.LlmSettingsViewDto;
import com.kfs.settings.LlmSettingsVaultService.SaveKeyCommand;
import com.kfs.settings.LlmSettingsVaultService.SavedApiKeyDto;
import com.kfs.settings.LlmSettingsVaultService.SetModeCommand;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/settings/llm")
public class LlmSettingsController {

    private final LlmSettingsVaultService vaultService;

    public LlmSettingsController(LlmSettingsVaultService vaultService) {
        this.vaultService = vaultService;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('VIEWER','ANALYST','COMPLIANCE_OFFICER','APPROVER','ADMIN','AUDITOR','DPO')")
    public LlmSettingsViewDto getSettings() {
        return vaultService.getSettingsView();
    }

    @PostMapping("/keys")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public ResponseEntity<SavedApiKeyDto> createKey(@RequestBody SaveKeyCommand cmd) {
        return ResponseEntity.status(HttpStatus.CREATED).body(vaultService.createKey(cmd));
    }

    @PutMapping("/keys/{keyId}")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public SavedApiKeyDto updateKey(@PathVariable UUID keyId, @RequestBody SaveKeyCommand cmd) {
        return vaultService.updateKey(keyId, cmd);
    }

    @PostMapping("/keys/{keyId}/test")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public ConnectionProbeResult testKey(
            @PathVariable UUID keyId,
            @RequestParam(defaultValue = "false") boolean runFallbackChat
    ) {
        return vaultService.testKeyConnection(keyId, runFallbackChat);
    }

    @PutMapping("/mode")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public LlmSettingsViewDto setMode(@RequestBody SetModeCommand cmd) {
        return vaultService.setRuntimeMode(cmd);
    }

    @DeleteMapping("/keys/{keyId}")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public LlmSettingsViewDto deleteKey(@PathVariable UUID keyId) {
        return vaultService.deleteKey(keyId);
    }

    @DeleteMapping("/keys")
    @PreAuthorize("hasAnyRole('COMPLIANCE_OFFICER','ADMIN')")
    public LlmSettingsViewDto revokeAll() {
        return vaultService.revokeAllKeys();
    }
}

