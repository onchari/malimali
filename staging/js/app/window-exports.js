// Functions called by name from data-click and other actions in the HTML.
// Modules do not create globals, so a new action must be added here
// (or assigned to window in its own module). Must load last.

import { showPage } from "../ui/navigation.js?build=3d98d81207b7";
import { toggleNotifPanel } from "../ui/notifications.js?build=3d98d81207b7";
import { deleteType, pickEmoji } from "../inventory/category-settings.js?build=3d98d81207b7";
import { showInventoryTab } from "../inventory/navigation.js?build=3d98d81207b7";
import {
  cancelEdit,
  editItem,
  setItemMode,
  updateProfitPreview,
} from "../inventory/item-form.js?build=3d98d81207b7";
import { saveItem } from "../inventory/save-item.js?build=3d98d81207b7";
import { onCodeInput, selectExistingItem } from "../inventory/code-lookup.js?build=3d98d81207b7";
import {
  clearInventorySearch,
  onInventorySearch,
} from "../inventory/stock-filters.js?build=3d98d81207b7";
import { closeStockMonitor } from "../inventory/stock-monitor.js?build=3d98d81207b7";
import {
  closeSheet,
  confirmRestock,
  countItemStock,
  deleteItem,
  openSellFromSheet,
  openSheet,
  toggleRestock,
  triggerSheetPhotoUpload,
} from "../inventory/item-detail.js?build=3d98d81207b7";
import {
  removeAddPhoto,
  triggerAddPhotoUpload,
} from "../inventory/item-photo.js?build=3d98d81207b7";
import {
  toggleAllWishlistSelection,
  updateWishlistSelection,
} from "../wishlist/selection.js?build=3d98d81207b7";
import { deleteWishlistItem, saveWishlistItem } from "../wishlist/form.js?build=3d98d81207b7";
import { restockFromMonitor } from "../wishlist/restock.js?build=3d98d81207b7";
import {
  beginPurchaseListPurchase,
  markPurchaseListItemStocked,
  returnPurchaseListItem,
} from "../wishlist/purchase-list.js?build=3d98d81207b7";
import {
  addWishlistSupplier,
  removeWishlistSupplier,
  selectWishlistUnit,
} from "../wishlist/suppliers.js?build=3d98d81207b7";
import { voidSale } from "../sales/void-sale.js?build=3d98d81207b7";
import { openSellModal } from "../sales/sell-modal.js?build=3d98d81207b7";
import { showBusinessLedgerCardInfo } from "../finance/ledger-cards.js?build=3d98d81207b7";
import {
  changeBusinessLedgerCustomRange,
  changeBusinessLedgerPeriod,
  getBusinessLedgerSnapshot,
} from "../finance/ledger-page.js?build=3d98d81207b7";
import {
  openBusinessLedgerForm,
  previewBusinessLedgerStockValue,
  updateBusinessLedgerForm,
} from "../finance/ledger-form.js?build=3d98d81207b7";
import {
  reverseBusinessLedgerEntry,
  saveBusinessLedgerEntry,
} from "../finance/ledger-entries.js?build=3d98d81207b7";
import { dashSetPeriod } from "../reports/dashboard.js?build=3d98d81207b7";
import { confirmCloseDay } from "../day/business-day.js?build=3d98d81207b7";
import { closePastSessionSheet } from "../day/past-sessions.js?build=3d98d81207b7";
import { setFirebaseEnvironment } from "../sync/environment.js?build=3d98d81207b7";
import { forcePushToFirebase } from "../sync/push.js?build=3d98d81207b7";
import { pullFromFirebase } from "../sync/pull.js?build=3d98d81207b7";
import {
  setAllProductionItemsUntracked,
} from "../sync/production-tools.js?build=3d98d81207b7";
import { runSyncDebug } from "../sync/debug.js?build=3d98d81207b7";
import { attemptLogin, confirmLogout } from "../auth/session.js?build=3d98d81207b7";
import {
  closeProfileSheet,
  closeUserMenu,
  showUserProfile,
  toggleUserMenu,
} from "../auth/user-menu.js?build=3d98d81207b7";
import { dismissInstall, triggerInstall } from "../pwa/install.js?build=3d98d81207b7";
import {
  applyAppUpdate,
  checkForAppUpdate,
  dismissAppUpdate,
  installAppUpdate,
} from "../pwa/updates.js?build=3d98d81207b7";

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
