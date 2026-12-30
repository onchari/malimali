// Functions called by name from data-click and other actions in the HTML.
// Modules do not create globals, so a new action must be added here
// (or assigned to window in its own module). Must load last.

import { showPage } from "../ui/navigation.js?build=f2f2b6aaa7da";
import { toggleNotifPanel } from "../ui/notifications.js?build=f2f2b6aaa7da";
import { deleteType, pickEmoji } from "../inventory/category-settings.js?build=f2f2b6aaa7da";
import { showInventoryTab } from "../inventory/navigation.js?build=f2f2b6aaa7da";
import {
  cancelEdit,
  editItem,
  setItemMode,
  updateProfitPreview,
} from "../inventory/item-form.js?build=f2f2b6aaa7da";
import { saveItem } from "../inventory/save-item.js?build=f2f2b6aaa7da";
import { onCodeInput, selectExistingItem } from "../inventory/code-lookup.js?build=f2f2b6aaa7da";
import {
  clearInventorySearch,
  onInventorySearch,
} from "../inventory/stock-filters.js?build=f2f2b6aaa7da";
import { closeStockMonitor } from "../inventory/stock-monitor.js?build=f2f2b6aaa7da";
import {
  closeSheet,
  confirmRestock,
  countItemStock,
  deleteItem,
  openSellFromSheet,
  openSheet,
  toggleRestock,
  triggerSheetPhotoUpload,
} from "../inventory/item-detail.js?build=f2f2b6aaa7da";
import {
  removeAddPhoto,
  triggerAddPhotoUpload,
} from "../inventory/item-photo.js?build=f2f2b6aaa7da";
import {
  toggleAllWishlistSelection,
  updateWishlistSelection,
} from "../wishlist/selection.js?build=f2f2b6aaa7da";
import { deleteWishlistItem, saveWishlistItem } from "../wishlist/form.js?build=f2f2b6aaa7da";
import { restockFromMonitor } from "../wishlist/restock.js?build=f2f2b6aaa7da";
import {
  beginPurchaseListPurchase,
  markPurchaseListItemStocked,
  returnPurchaseListItem,
} from "../wishlist/purchase-list.js?build=f2f2b6aaa7da";
import {
  addWishlistSupplier,
  removeWishlistSupplier,
  selectWishlistUnit,
} from "../wishlist/suppliers.js?build=f2f2b6aaa7da";
import { voidSale } from "../sales/void-sale.js?build=f2f2b6aaa7da";
import { openSellModal } from "../sales/sell-modal.js?build=f2f2b6aaa7da";
import { showBusinessLedgerCardInfo } from "../finance/ledger-cards.js?build=f2f2b6aaa7da";
import {
  changeBusinessLedgerCustomRange,
  changeBusinessLedgerPeriod,
  getBusinessLedgerSnapshot,
} from "../finance/ledger-page.js?build=f2f2b6aaa7da";
import {
  openBusinessLedgerForm,
  previewBusinessLedgerStockValue,
  updateBusinessLedgerForm,
} from "../finance/ledger-form.js?build=f2f2b6aaa7da";
import {
  reverseBusinessLedgerEntry,
  saveBusinessLedgerEntry,
} from "../finance/ledger-entries.js?build=f2f2b6aaa7da";
import { dashSetPeriod } from "../reports/dashboard.js?build=f2f2b6aaa7da";
import { confirmCloseDay } from "../day/business-day.js?build=f2f2b6aaa7da";
import { closePastSessionSheet } from "../day/past-sessions.js?build=f2f2b6aaa7da";
import { setFirebaseEnvironment } from "../sync/environment.js?build=f2f2b6aaa7da";
import { forcePushToFirebase } from "../sync/push.js?build=f2f2b6aaa7da";
import { pullFromFirebase } from "../sync/pull.js?build=f2f2b6aaa7da";
import {
  setAllProductionItemsUntracked,
} from "../sync/production-tools.js?build=f2f2b6aaa7da";
import { runSyncDebug } from "../sync/debug.js?build=f2f2b6aaa7da";
import { attemptLogin, confirmLogout } from "../auth/session.js?build=f2f2b6aaa7da";
import {
  closeProfileSheet,
  closeUserMenu,
  showUserProfile,
  toggleUserMenu,
} from "../auth/user-menu.js?build=f2f2b6aaa7da";
import { dismissInstall, triggerInstall } from "../pwa/install.js?build=f2f2b6aaa7da";
import {
  applyAppUpdate,
  checkForAppUpdate,
  dismissAppUpdate,
  installAppUpdate,
} from "../pwa/updates.js?build=f2f2b6aaa7da";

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
