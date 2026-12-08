export {
    applyTheme,
    persistThemePreference,
    readThemePreference,
    resolveTheme,
    THEME_PREFERENCES,
    THEME_STORAGE_KEY,
} from './theme/preference';
export type { MatchMedia, PreferenceStorage, ResolvedTheme, ThemePreference } from './theme/preference';

export {
    canUseViewTransitions,
    viewTransitionName,
    viewTransitionStyle,
    withViewTransition,
} from './motion/view-transition';
export { readableTint, safeTint, TINT_TEXT_RESET, tintStyle } from './theme/tint';
export type { ViewTransitionDocument } from './motion/view-transition';
export { prefersReducedMotion, useReducedMotion } from './motion/reduced-motion';
export type { MotionMatchMedia } from './motion/reduced-motion';
export { loadMotion, useMotion } from './motion/lazy-motion';
export type { MotionModule } from './motion/lazy-motion';

export { createFormatters } from './i18n/formatters';
export type { Formatters } from './i18n/formatters';
export { UiProvider, useLocale, useUiMessages } from './i18n/ui-provider';
export type { UiProviderProps } from './i18n/ui-provider';
export type { UiMessages } from './i18n/ui-messages';

export { Button, buttonClassName } from './components/button/button';
export type { ButtonProps, ButtonSize, ButtonVariant } from './components/button/button';
export { ActionMenu } from './components/action-menu/action-menu';
export type { ActionMenuProps } from './components/action-menu/action-menu';
export { FilterBar, filterField } from './components/filter-bar/filter-bar';
export type {
    FilterBarColumn,
    FilterBarColumns,
    FilterBarDateRange,
    FilterBarDateRangeField,
    FilterBarEntityField,
    FilterBarEnumField,
    FilterBarField,
    FilterBarMultiEnumField,
    FilterBarOption,
    FilterBarProps,
    FilterBarSearch,
    FilterBarSort,
    FilterBarSortOption,
    FilterBarSortValue,
} from './components/filter-bar/filter-bar';
export { LegacyFilterBar } from './components/filter-bar/legacy-filter-bar';
export type {
    LegacyFilterBarDate,
    LegacyFilterBarFilter,
    LegacyFilterBarMulti,
    LegacyFilterBarProps,
    LegacyFilterBarSelect,
    LegacyFilterBarText,
} from './components/filter-bar/legacy-filter-bar';
export { EmptyValue } from './components/empty-value/empty-value';
export type { EmptyValueProps } from './components/empty-value/empty-value';
export { TechnicalDetails } from './components/technical-details/technical-details';
export type { TechnicalDetail, TechnicalDetailsProps } from './components/technical-details/technical-details';
export { IconButton } from './components/icon-button/icon-button';
export { Tooltip, useTooltip } from './components/tooltip/tooltip';
export type { TooltipProps, TooltipState, TooltipTriggerProps } from './components/tooltip/tooltip';
export {
    Hovercard,
    HOVERCARD_LONG_PRESS_MS,
    HOVERCARD_OPEN_DELAY_MS,
    useHovercard,
    useHovercardHide,
} from './components/hovercard/hovercard';
export type {
    HovercardOptions,
    HovercardProps,
    HovercardState,
    HovercardTriggerProps,
} from './components/hovercard/hovercard';
export type { IconButtonProps } from './components/icon-button/icon-button';
export { Field } from './components/field/field';
export type { FieldControlProps, FieldProps } from './components/field/field';
export { Input } from './components/input/input';
export type { InputProps } from './components/input/input';
export { Textarea } from './components/textarea/textarea';
export type { TextareaProps } from './components/textarea/textarea';
export { Select } from './components/select/select';
export type { SelectProps } from './components/select/select';
export { Combobox } from './components/combobox/combobox';
export type { ComboboxOption, ComboboxProps } from './components/combobox/combobox';
export { DateInput } from './components/date-input/date-input';
export type { DateInputProps } from './components/date-input/date-input';
export { Checkbox } from './components/checkbox/checkbox';
export type { CheckboxProps } from './components/checkbox/checkbox';
export { Switch } from './components/switch/switch';
export type { SwitchProps } from './components/switch/switch';
export { Anchor } from './components/anchor/anchor';
export type { AnchorProps, AnchorVariant } from './components/anchor/anchor';
export { ExternalLink } from './components/external-link/external-link';
export type { ExternalLinkProps } from './components/external-link/external-link';
export { Card } from './components/card/card';
export type { CardProps } from './components/card/card';
export { Section } from './components/section/section';
export type { SectionProps } from './components/section/section';
export { STATUS_TINT_CLASSES, StatusDot, StatusPill } from './components/status/status';
export type { StatusDotProps, StatusPillProps, StatusTone } from './components/status/status';
export { Avatar } from './components/avatar/avatar';
export type { AvatarProps, AvatarSize } from './components/avatar/avatar';
export { PeekCard } from './components/peek-card/peek-card';
export type {
    PeekCardAction,
    PeekCardActionProps,
    PeekCardFact,
    PeekCardProps,
} from './components/peek-card/peek-card';
export { EntityChip } from './components/entity-chip/entity-chip';
export type { EntityChipProps, EntityChipTone, EntityChipTriggerProps } from './components/entity-chip/entity-chip';
export { Badge } from './components/badge/badge';
export type { BadgeProps, BadgeTone } from './components/badge/badge';
export { Banner } from './components/banner/banner';
export type { BannerProps, BannerTone } from './components/banner/banner';
export { Monogram } from './components/monogram/monogram';
export type { MonogramProps } from './components/monogram/monogram';
export { Skeleton } from './components/skeleton/skeleton';
export type { SkeletonProps } from './components/skeleton/skeleton';
export { EmptyState } from './components/empty-state/empty-state';
export { BRAND_LOCKUP_MIN_WIDTH, BRAND_MARK_MIN_SIZE, BrandLockup, BrandMark } from './components/brand/brand-mark';
export type { BrandLockupProps, BrandMarkProps } from './components/brand/brand-mark';
export { BrandRobot, RobotGuide } from './components/brand/brand-robot';
export type { BrandRobotProps, RobotGuideProps, RobotPose, RobotSize } from './components/brand/brand-robot';
export type { EmptyStateProps } from './components/empty-state/empty-state';
export { ErrorState } from './components/error-state/error-state';
export type { ErrorStateProps } from './components/error-state/error-state';
export { Pagination } from './components/pagination/pagination';
export type { PaginationProps } from './components/pagination/pagination';
export { CodeText } from './components/code-text/code-text';
export type { CodeTextProps } from './components/code-text/code-text';
export { COPY_FEEDBACK_MS, CopyButton } from './components/copy-button/copy-button';
export type { CopyButtonProps } from './components/copy-button/copy-button';
export { RelativeTime } from './components/relative-time/relative-time';
export type { RelativeTimeProps } from './components/relative-time/relative-time';
export { SkipLink } from './components/skip-link/skip-link';
export type { SkipLinkProps } from './components/skip-link/skip-link';
export { Dialog } from './components/dialog/dialog';
export type { DialogProps, DialogSize } from './components/dialog/dialog';
export { ConfirmDialog } from './components/confirm-dialog/confirm-dialog';
export type { ConfirmDialogProps } from './components/confirm-dialog/confirm-dialog';
export { FeedbackDialog, FeedbackFields, feedbackReport } from './components/feedback/feedback-dialog';
export { FeedbackLauncher } from './components/feedback/feedback-launcher';
export type { FeedbackLauncherProps } from './components/feedback/feedback-launcher';
export type {
    CaptureProblem,
    FeedbackDialogProps,
    FeedbackFieldsProps,
    FeedbackReport,
    FeedbackScreenshot,
    FeedbackTexts,
} from './components/feedback/feedback-dialog';
export { ScreenshotEditor } from './components/feedback/screenshot-editor';
export type { ScreenshotEditorProps, ScreenshotEditorTexts } from './components/feedback/screenshot-editor';
export { flatten, MAX_SCREENSHOT_WIDTH } from './components/feedback/raster';
export type { Mark, MarkTool, RasterImage } from './components/feedback/raster';
export { decodeJpeg, encodeJpeg, encodeJpegToFit, isJpegDataUrl } from './components/feedback/jpeg';
export type { JpegDataUrl, JpegEncoder } from './components/feedback/jpeg';
export {
    decodeHandoffFragment,
    encodeHandoffFragment,
    FEEDBACK_MESSAGE_MAX,
    FEEDBACK_PATH,
    feedbackHandoffSchema,
    HANDOFF_MAX_LENGTH,
    pageAddress,
    prepareHandoff,
} from './components/feedback/handoff';
export type { FeedbackHandoff, PreparedHandoff } from './components/feedback/handoff';
export { Drawer } from './components/drawer/drawer';
export type { DrawerProps, DrawerSide, DrawerSize } from './components/drawer/drawer';
export { CommandPalette } from './components/command-palette/command-palette';
export type {
    CommandPaletteGroup,
    CommandPaletteItem,
    CommandPaletteKeyHint,
    CommandPaletteProps,
} from './components/command-palette/command-palette';
export { Menu } from './components/menu/menu';
export type {
    MenuEntry,
    MenuHeadingEntry,
    MenuItemEntry,
    MenuLinkEntry,
    MenuProps,
    MenuSeparatorEntry,
    MenuTriggerProps,
} from './components/menu/menu';
export { SegmentedControl } from './components/segmented-control/segmented-control';
export type { SegmentedControlProps, SegmentedOption } from './components/segmented-control/segmented-control';
export { Tabs } from './components/tabs/tabs';
export type { TabDefinition, TabsProps, TabTriggerProps } from './components/tabs/tabs';
export { Toaster } from './components/toaster/toaster';
export { DEFAULT_TOAST_DURATION_MS, useToast } from './components/toaster/toast-store';
export type {
    ToastApi,
    ToastInput,
    ToastPromiseMessages,
    ToastRecord,
    ToastTone,
} from './components/toaster/toast-store';
export { Spinner } from './components/spinner/spinner';
export type { SpinnerProps } from './components/spinner/spinner';
export { VisuallyHidden } from './components/visually-hidden/visually-hidden';
export type { VisuallyHiddenProps } from './components/visually-hidden/visually-hidden';

export { useZodForm } from './forms/use-zod-form';
export type { UseZodFormOptions, ZodForm } from './forms/use-zod-form';
export { Form, FormSubmit } from './forms/form';
export type { FormProps, FormSubmitProps } from './forms/form';
export { errorMessage, FormField } from './forms/form-field';
export type { CheckboxControlProps, FormFieldControl, FormFieldProps, TextControlProps } from './forms/form-field';
export { applyServerErrors, toFieldName } from './forms/server-errors';
export type { ServerFieldError } from './forms/server-errors';
export { SensitiveInput, useSensitiveInput } from './forms/sensitive-input';
export type { SensitiveInputHandle, SensitiveInputProps } from './forms/sensitive-input';

export { FINGERPRINT_COLOURS, FINGERPRINT_GRID_SIZE, fingerprintColour } from './components/trust-mark/fingerprint';
export type { TrustMarkFingerprint } from './components/trust-mark/fingerprint';
export { TrustMark } from './components/trust-mark/trust-mark';
export type { TrustMarkProps, TrustMarkSize, TrustMarkState } from './components/trust-mark/trust-mark';

export { columnLabel, DataTable } from './components/data-table/data-table';
export type {
    DataTableEmpty,
    DataTableError,
    DataTableExpansion,
    DataTableGroup,
    DataTableGrouping,
    DataTablePage,
    DataTableProps,
    DataTableSelection,
    DataTableView,
} from './components/data-table/data-table';
export { createDataTableColumnHelper, dataTableFeatures } from './components/data-table/columns';
export type {
    ColumnFilter,
    ColumnFiltersState,
    ColumnSort,
    ColumnVisibilityState,
    DataTableCellContext,
    DataTableColumnDef,
    DataTableColumnFilter,
    DataTableColumnHelper,
    DataTableColumnMeta,
    DataTableFeatures,
    DataTableFilterOption,
    DataTableHeaderContext,
    DataTableRow,
    RowData,
    RowSelectionState,
    SortingState,
} from './components/data-table/columns';
export type { DataTableStorage } from './components/data-table/visibility-storage';

export { EngineSwitcher } from './components/engine-switcher/engine-switcher';
export type {
    CurrentEngine,
    EngineStatus,
    EngineSwitcherProps,
    SwitchableEngine,
} from './components/engine-switcher/engine-switcher';

export { LanguageSwitch } from './components/language-switch/language-switch';
export type { LanguageOption, LanguageSwitchProps } from './components/language-switch/language-switch';

export { Gallery, GALLERY_ENTRIES } from './gallery';
export type { GalleryEntry } from './gallery-entry';

/** For apps' jsdom tests: stand-ins for `<dialog>`, the Popover API and `matchMedia`. Tree-shaken from bundles. */
export { installDomGaps, setMedia } from './testing/dom-gaps';
