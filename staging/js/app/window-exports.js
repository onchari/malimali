// Functions called by name from data-click and other actions in the HTML.
// Modules do not create globals, so a new action must be added here
// (or assigned to window in its own module). Must load last.

import { showPage } from "../ui/navigation.js?build=80e509788720";
import { toggleNotifPanel } from "../ui/notifications.js?build=80e509788720";
import { deleteType, pickEmoji } from "../inventory/category-settings.js?build=80e509788720";
import { showInventoryTab } from "../inventory/navigation.js?build=80e509788720";
import {
  cancelEdit,
  editItem,
  setItemMode,
  updateProfitPreview,
} from "../inventory/item-form.js?build=80e509788720";
import { saveItem } from "../inventory/save-item.js?build=80e509788720";
import { onCodeInput, selectExistingItem } from "../inventory/code-lookup.js?build=80e509788720";
import {
  clearInventorySearch,
  onInventorySearch,
} from "../inventory/stock-filters.js?build=80e509788720";
import { closeStockMonitor } from "../inventory/stock-monitor.js?build=80e509788720";
import {
  closeSheet,
  confirmRestock,
  countItemStock,
  deleteItem,
  openSellFromSheet,
  openSheet,
  toggleRestock,
  triggerSheetPhotoUpload,
} from "../inventory/item-detail.js?build=80e509788720";
import {
  removeAddPhoto,
  triggerAddPhotoUpload,
} from "../inventory/item-photo.js?build=80e509788720";
import {
  toggleAllWishlistSelection,
  updateWishlistSelection,
} from "../wishlist/selection.js?build=80e509788720";
import { deleteWishlistItem, saveWishlistItem } from "../wishlist/form.js?build=80e509788720";
import { restockFromMonitor } from "../wishlist/restock.js?build=80e509788720";
import {
  beginPurchaseListPurchase,
  markPurchaseListItemStocked,
  returnPurchaseListItem,
} from "../wishlist/purchase-list.js?build=80e509788720";
import {
  addWishlistSupplier,
  removeWishlistSupplier,
  selectWishlistUnit,
} from "../wishlist/suppliers.js?build=80e509788720";
import { voidSale } from "../sales/void-sale.js?build=80e509788720";
import { openSellModal } from "../sales/sell-modal.js?build=80e509788720";
import { showBusinessLedgerCardInfo } from "../finance/ledger-cards.js?build=80e509788720";
import {
  changeBusinessLedgerCustomRange,
  changeBusinessLedgerPeriod,
  getBusinessLedgerSnapshot,
} from "../finance/ledger-page.js?build=80e509788720";
import {
  openBusinessLedgerForm,
  previewBusinessLedgerStockValue,
  updateBusinessLedgerForm,
} from "../finance/ledger-form.js?build=80e509788720";
import {
  reverseBusinessLedgerEntry,
  saveBusinessLedgerEntry,
} from "../finance/ledger-entries.js?build=80e509788720";
import { dashSetPeriod } from "../reports/dashboard.js?build=80e509788720";
import { confirmCloseDay } from "../day/business-day.js?build=80e509788720";
import { closePastSessionSheet } from "../day/past-sessions.js?build=80e509788720";
import { setFirebaseEnvironment } from "../sync/environment.js?build=80e509788720";
import { forcePushToFirebase } from "../sync/push.js?build=80e509788720";
import { pullFromFirebase } from "../sync/pull.js?build=80e509788720";
import {
  setAllProductionItemsUntracked,
} from "../sync/production-tools.js?build=80e509788720";
import { runSyncDebug } from "../sync/debug.js?build=80e509788720";
import { attemptLogin, confirmLogout } from "../auth/session.js?build=80e509788720";
import {
  closeProfileSheet,
  closeUserMenu,
  showUserProfile,
  toggleUserMenu,
} from "../auth/user-menu.js?build=80e509788720";
import { dismissInstall, triggerInstall } from "../pwa/install.js?build=80e509788720";
import {
  applyAppUpdate,
  checkForAppUpdate,
  dismissAppUpdate,
  installAppUpdate,
} from "../pwa/updates.js?build=80e509788720";

Object.assign(window, {
  addWishlistSupplier,
  applyAppUpdate,
  attemptLogin,
  beginPurchaseListPurchase,
  cancelEdit,
  changeBusinessLedgerCustomRange,
  changeBusinessLedgerPeriod,
  checkForAppUpdate,
  clearInventorySearch,
  closePastSessionSheet,
  closeProfileSheet,
  closeSheet,
  closeStockMonitor,
  closeUserMenu,
  confirmCloseDay,
  confirmLogout,
  confirmRestock,
  countItemStock,
  dashSetPeriod,
  deleteItem,
  deleteType,
  deleteWishlistItem,
  dismissAppUpdate,
  dismissInstall,
  editItem,
  forcePushToFirebase,
  getBusinessLedgerSnapshot,
  installAppUpdate,
  markPurchaseListItemStocked,
  onCodeInput,
  onInventorySearch,
  openBusinessLedgerForm,
  openSellFromSheet,
  openSellModal,
  openSheet,
  pickEmoji,
  previewBusinessLedgerStockValue,
  pullFromFirebase,
  removeAddPhoto,
  removeWishlistSupplier,
  restockFromMonitor,
  returnPurchaseListItem,
  reverseBusinessLedgerEntry,
  runSyncDebug,
  saveBusinessLedgerEntry,
  saveItem,
  saveWishlistItem,
  selectExistingItem,
  selectWishlistUnit,
  setAllProductionItemsUntracked,
  setFirebaseEnvironment,
  setItemMode,
  showBusinessLedgerCardInfo,
  showInventoryTab,
  showPage,
  showUserProfile,
  toggleAllWishlistSelection,
  toggleNotifPanel,
  toggleRestock,
  toggleUserMenu,
  triggerAddPhotoUpload,
  triggerInstall,
  triggerSheetPhotoUpload,
  updateBusinessLedgerForm,
  updateProfitPreview,
  updateWishlistSelection,
  voidSale,
});
