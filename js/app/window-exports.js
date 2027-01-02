// Functions called by name from data-click and other actions in the HTML.
// Modules do not create globals, so a new action must be added here
// (or assigned to window in its own module). Must load last.

import { showPage } from "../ui/navigation.js";
import { toggleNotifPanel } from "../ui/notifications.js";
import { deleteType, pickEmoji } from "../inventory/category-settings.js";
import { showInventoryTab } from "../inventory/navigation.js";
import {
  cancelEdit,
  editItem,
  setItemMode,
  updateProfitPreview,
} from "../inventory/item-form.js";
import { saveItem } from "../inventory/save-item.js";
import { onCodeInput, selectExistingItem } from "../inventory/code-lookup.js";
import {
  clearInventorySearch,
  onInventorySearch,
} from "../inventory/stock-filters.js";
import { closeStockMonitor } from "../inventory/stock-monitor.js";
import {
  closeSheet,
  closeStockActions,
  confirmRestock,
  countItemStock,
  countFromStockActions,
  countStockConflict,
  changeStockTrackingFromDetails,
  deleteItem,
  openSellFromSheet,
  openSheet,
  restockFromStockActions,
  startTrackingFromDetail,
  stopTrackingFromDetail,
  toggleStockActions,
  toggleRestock,
  triggerSheetPhotoUpload,
} from "../inventory/item-detail.js";
import {
  removeAddPhoto,
  triggerAddPhotoUpload,
} from "../inventory/item-photo.js";
import {
  toggleAllWishlistSelection,
  updateWishlistSelection,
} from "../wishlist/selection.js";
import { deleteWishlistItem, saveWishlistItem } from "../wishlist/form.js";
import { restockFromMonitor } from "../wishlist/restock.js";
import {
  beginPurchaseListPurchase,
  markPurchaseListItemStocked,
  returnPurchaseListItem,
} from "../wishlist/purchase-list.js";
import {
  addWishlistSupplier,
  removeWishlistSupplier,
  selectWishlistUnit,
} from "../wishlist/suppliers.js";
import { voidSale } from "../sales/void-sale.js";
import { openSellModal } from "../sales/sell-modal.js";
import { showBusinessLedgerCardInfo } from "../finance/ledger-cards.js";
import {
  changeBusinessLedgerCustomRange,
  changeBusinessLedgerPeriod,
  getBusinessLedgerSnapshot,
} from "../finance/ledger-page.js";
import {
  openBusinessLedgerForm,
  previewBusinessLedgerStockValue,
  updateBusinessLedgerForm,
} from "../finance/ledger-form.js";
import {
  reverseBusinessLedgerEntry,
  saveBusinessLedgerEntry,
} from "../finance/ledger-entries.js";
import { dashSetPeriod } from "../reports/dashboard.js";
import { confirmCloseDay } from "../day/business-day.js";
import { closePastSessionSheet } from "../day/past-sessions.js";
import { setFirebaseEnvironment } from "../sync/environment.js";
import { forcePushToFirebase } from "../sync/push.js";
import { pullFromFirebase } from "../sync/pull.js";
import {
  setAllProductionItemsUntracked,
} from "../sync/production-tools.js";
import { runSyncDebug } from "../sync/debug.js";
import { attemptLogin, confirmLogout } from "../auth/session.js";
import {
  closeProfileSheet,
  closeUserMenu,
  showUserProfile,
  toggleUserMenu,
} from "../auth/user-menu.js";
import { dismissInstall, triggerInstall } from "../pwa/install.js";
import {
  applyAppUpdate,
  checkForAppUpdate,
  dismissAppUpdate,
  installAppUpdate,
} from "../pwa/updates.js";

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
  closeStockActions,
  closeStockMonitor,
  closeUserMenu,
  confirmCloseDay,
  confirmLogout,
  confirmRestock,
  countItemStock,
  countFromStockActions,
  countStockConflict,
  changeStockTrackingFromDetails,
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
  restockFromStockActions,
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
  startTrackingFromDetail,
  stopTrackingFromDetail,
  showBusinessLedgerCardInfo,
  showInventoryTab,
  toggleStockActions,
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
