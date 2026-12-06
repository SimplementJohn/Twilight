/* Twilight — cookie banners: known consent platforms (CMP).
 * Original rule set written for Twilight (selectors observed on public sites), MIT.
 *
 * Fields (all CSS selectors, comma lists allowed):
 *   box     visible banner / dialog of the CMP (presence test)
 *   reject  refusal buttons (still checked against the accept vocabulary before a click)
 *   open    "settings / customize" button, used when no refusal button exists
 *   panel   settings panel opened by `open` (scope for toggles + save)
 *   save    "save my choices" button of the panel
 *   hide    leftovers hidden with CSS once handled (or when nothing could be clicked)
 *   shadow  host element whose open shadow root holds the CMP
 *   unlock  classes the CMP puts on <html>/<body> to block scrolling
 *   hosts   RegExp on the frame hostname: rule only runs there
 *   frame   banner content lives in an iframe: the parent page only hides it if it stays
 */
(function (g) {
  "use strict";
  if (g.TwilightCookieRules) return;

  g.TwilightCookieRules = [
    {
      name: "Didomi",
      box: "#didomi-notice, #didomi-popup .didomi-popup-container, #didomi-consent-popup",
      reject: "#didomi-notice-disagree-button, .didomi-continue-without-agreeing, #didomi-notice-disagree-button-with-close",
      open: "#didomi-notice-learn-more-button",
      panel: "#didomi-popup .didomi-popup-container, #didomi-consent-popup",
      save: ".didomi-consent-popup-actions .didomi-components-button:not(.didomi-button-highlight), #didomi-consent-popup-save-button",
      hide: "#didomi-host, .didomi-popup-backdrop",
      unlock: "didomi-popup-open",
    },
    {
      name: "OneTrust",
      box: "#onetrust-banner-sdk, #onetrust-pc-sdk",
      reject: "#onetrust-reject-all-handler, .ot-pc-refuse-all-handler, #onetrust-pc-sdk .ot-pc-refuse-all-handler",
      open: "#onetrust-pc-btn-handler",
      panel: "#onetrust-pc-sdk",
      save: ".save-preference-btn-handler",
      hide: "#onetrust-consent-sdk, .onetrust-pc-dark-filter",
    },
    {
      name: "Axeptio",
      shadow: "#axeptio_overlay, .axeptio_mount",
      box: "#axeptio_overlay .axeptio_widget, #axeptio_overlay [role=dialog], .axeptio_widget, #axeptio_overlay",
      reject: "#axeptio_btn_dismiss, button[id*=dismiss i]",
      open: "#axeptio_btn_configure",
      save: "#axeptio_btn_next, #axeptio_btn_validate",
      hide: "#axeptio_overlay",
    },
    {
      name: "Sirdata",
      box: "#sd-cmp",
      hide: "#sd-cmp",
    },
    {
      name: "Quantcast Choice",
      box: "#qc-cmp2-ui, .qc-cmp2-container",
      open: ".qc-cmp2-summary-buttons button[mode=secondary]",
      panel: "#qc-cmp2-ui",
      save: ".qc-cmp2-footer button[mode=primary]",
      hide: ".qc-cmp2-container, #qc-cmp2-container",
      unlock: "qc-cmp-ui-showing",
    },
    {
      name: "Cookiebot",
      box: "#CybotCookiebotDialog",
      reject: "#CybotCookiebotDialogBodyButtonDecline, #CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll, #CybotCookiebotDialogBodyButtonDeclineAll",
      open: "#CybotCookiebotDialogBodyLevelButtonCustomize, #CybotCookiebotDialogBodyButtonDetails",
      panel: "#CybotCookiebotDialog",
      save: "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowallSelection, #CybotCookiebotDialogBodyButtonAcceptSelected",
      hide: "#CybotCookiebotDialog, #CybotCookiebotDialogBodyUnderlay",
    },
    {
      name: "Usercentrics",
      shadow: "#usercentrics-root, #usercentrics-cmp-ui",
      box: "[data-testid=uc-default-banner], [data-testid=uc-center-container], #uc-center-container, #focus-lock-id, [role=dialog], .cmp-wrapper",
      reject: "[data-testid=uc-deny-all-button], button#deny, button.deny",
      open: "[data-testid=uc-more-button], button#more, button.more",
      save: "[data-testid=uc-save-button], button#save",
      hide: "#usercentrics-root, #usercentrics-cmp-ui",
    },
    {
      name: "TrustArc",
      box: "#truste-consent-track, #consent_blackbar, .truste_box_overlay",
      reject: "#truste-consent-required",
      hide: "#consent_blackbar, .truste_overlay, .truste_box_overlay",
      frame: "iframe[src*='trustarc.com']",
    },
    {
      name: "TrustArc",
      hosts: /(^|\.)trustarc\.com$/,
      box: "body",
      reject: ".rejectAll, a.rejectAll, .declineAllButtonLower",
    },
    {
      name: "Sourcepoint",
      box: "div[id^='sp_message_container_']",
      hide: "div[id^='sp_message_container_']",
      unlock: "sp-message-open",
      frame: "iframe[id^='sp_message_iframe'], iframe[src*='privacy-mgmt.com'], iframe[title*='consent' i]",
    },
    {
      name: "Sourcepoint",
      hosts: /(^|\.)(privacy-mgmt\.com|sourcepoint\.com|sp-prod\.net)$|^(cmp|consent)\.(?!google\.|youtube\.)/,
      box: ".message-container, .message, #notice, body",
      reject: "button.sp_choice_type_REJECT_ALL, button.sp_choice_type_13, .sp_choice_type_REJECT_ALL",
      open: "button.sp_choice_type_12",
      save: "button.sp_choice_type_SAVE_AND_EXIT",
    },
    {
      name: "Google",
      hosts: /^consent\.(google|youtube)\./,
      box: "body",
      reject: "form[action*='save'] button[aria-label*='refuser' i], button[aria-label*='Reject all' i], button[aria-label*='Tout refuser' i]",
    },
    {
      name: "Google",
      hosts: /(^|\.)google\.[a-z.]+$/,
      box: "#CXQnmb, div[role=dialog]:has(#W0wltc), div[aria-modal=true]:has(form[action*='consent'])",
      reject: "#W0wltc",
    },
    {
      name: "YouTube",
      hosts: /(^|\.)youtube\.com$/,
      box: "ytd-consent-bump-v2-lightbox, tp-yt-paper-dialog:has(ytd-consent-bump-v2-lightbox)",
      reject: "ytd-consent-bump-v2-lightbox button[aria-label*='refuser' i], ytd-consent-bump-v2-lightbox button[aria-label*='Reject' i]",
      hide: "tp-yt-paper-dialog:has(ytd-consent-bump-v2-lightbox), tp-yt-iron-overlay-backdrop",
    },
    {
      name: "Facebook / Instagram",
      hosts: /(^|\.)(facebook|instagram|messenger|threads)\.(com|net)$/,
      box: "div[role=dialog]:has([data-cookiebanner])",
      reject: "[data-cookiebanner=accept_only_essential_button]",
    },
    {
      name: "Amazon",
      box: "#sp-cc",
      reject: "#sp-cc-rejectall-link",
      hide: "#sp-cc",
    },
    {
      name: "Cookie Law Info",
      box: "#cookie-law-info-bar, .cli-modal",
      reject: "#cookie_action_close_header_reject, .cli_action_button[data-cli_action=reject], .cky-btn-reject",
      open: ".cli_settings_button",
      save: "#wt-cli-privacy-save-btn",
      hide: "#cookie-law-info-bar, .cli-modal-backdrop, #cookie-law-info-again",
    },
    {
      name: "CookieYes",
      box: ".cky-consent-container, .cky-modal.cky-modal-open",
      reject: ".cky-btn-reject",
      open: ".cky-btn-customize",
      panel: ".cky-modal",
      save: ".cky-btn-preferences",
      hide: ".cky-consent-container, .cky-overlay, .cky-modal",
    },
    {
      name: "Complianz",
      box: ".cmplz-cookiebanner:not(.cmplz-hidden)",
      reject: ".cmplz-deny",
      open: ".cmplz-view-preferences",
      save: ".cmplz-save-preferences",
      hide: ".cmplz-cookiebanner",
    },
    {
      name: "Iubenda",
      box: "#iubenda-cs-banner",
      reject: ".iubenda-cs-reject-btn",
      open: ".iubenda-cs-customize-btn",
      hide: "#iubenda-cs-banner",
    },
    {
      name: "Commanders Act",
      box: "#tc-privacy-wrapper, #footer_tc_privacy, #popin_tc_privacy, #privacy-iframe",
      hide: "#tc-privacy-wrapper, #footer_tc_privacy, #popin_tc_privacy, #popin_tc_privacy_container_button, #tc_privacy_overlay",
      unlock: "tc-modal-open",
    },
    {
      name: "consentmanager",
      shadow: "#cmpwrapper",
      box: "#cmpbox, .cmpboxinner",
      reject: ".cmpboxbtnno, a.cmptxt_btn_no",
      open: ".cmpboxbtncustom",
      save: ".cmpboxbtnsave, .cmpboxbtnyescustomchoices",
      hide: "#cmpbox, #cmpbox2, #cmpwrapper",
    },
    {
      name: "Ketch",
      box: "#lanyard_root [role=dialog], #lanyard_root > div",
      reject: "#lanyard_root button[aria-label*='reject' i]",
      hide: "#lanyard_root",
    },
    {
      name: "Osano",
      box: ".osano-cm-dialog:not(.osano-cm-dialog--hidden), .osano-cm-info-dialog--visible",
      reject: ".osano-cm-denyAll, .osano-cm-deny",
      save: ".osano-cm-save",
      hide: ".osano-cm-dialog, .osano-cm-window__dialog",
    },
    {
      name: "Termly",
      box: "[data-tid=banner-wrapper], #termly-code-snippet-support [role=dialog]",
      reject: "[data-tid=banner-decline]",
      hide: "[data-tid=banner-wrapper]",
    },
    {
      name: "Borlabs",
      box: "#BorlabsCookieBox ._brlbs-box, #BorlabsCookieBox .brlbs-cmpnt-dialog, #BorlabsCookieBox [role=dialog]",
      reject: "#BorlabsCookieBox [data-cookie-refuse], #BorlabsCookieBox ._brlbs-refuse-btn a, .brlbs-btn-accept-only-essential",
      hide: "#BorlabsCookieBox, #BorlabsCookieBoxWrap",
    },
    {
      name: "Moove GDPR",
      box: "#moove_gdpr_cookie_info_bar:not(.moove-gdpr-info-bar-hidden)",
      reject: ".moove-gdpr-infobar-reject-btn",
      hide: "#moove_gdpr_cookie_info_bar",
    },
    {
      name: "Klaro",
      box: ".klaro .cookie-notice, .klaro .cookie-modal",
      reject: ".klaro .cn-decline, .klaro .cm-btn-decline",
      hide: ".klaro .cookie-notice, .klaro .cookie-modal",
    },
    {
      name: "Tarteaucitron",
      box: "#tarteaucitronAlertBig, #tarteaucitron #tarteaucitronServices",
      reject: "#tarteaucitronAllDenied2, #tarteaucitronAllDenied",
      hide: "#tarteaucitronAlertBig, #tarteaucitronBack, #tarteaucitron",
    },
    {
      name: "Funding Choices",
      box: ".fc-consent-root .fc-dialog, .fc-consent-root",
      reject: ".fc-cta-do-not-consent, .fc-cta-reject",
      open: ".fc-cta-manage-options",
      panel: ".fc-consent-root",
      save: ".fc-confirm-choices",
      hide: ".fc-consent-root",
    },
    {
      name: "Cookie Notice",
      box: "#cookie-notice.cookie-notice-visible, #cookie-notice",
      reject: "#cn-refuse-cookie",
      hide: "#cookie-notice",
    },
    {
      name: "Shopify",
      box: "#shopify-pc__banner",
      reject: "#shopify-pc__banner__btn-decline",
      hide: "#shopify-pc__banner",
    },
  ];
})(globalThis);
