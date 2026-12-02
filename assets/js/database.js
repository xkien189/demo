/**
 * ClubDatabase (ClubStorage) - Cloud Firestore & Local Cache Architecture
 * Quản lý dữ liệu đồng bộ thời gian thực với Google Firebase Cloud Firestore,
 * duy trì bộ nhớ đệm an toàn tại LocalStorage để hoạt động mượt mà và hỗ trợ ngoại tuyến.
 * Không chứa dữ liệu mẫu (mock data) hay mật khẩu tĩnh trong mã nguồn client.
 */
(function() {
    'use strict';

    // Danh sách các bộ dữ liệu được quản lý trong hệ thống CLB
    const MANAGED_KEYS = [
        "club_members",
        "club_users",
        "club_departments",
        "club_tasks",
        "club_events",
        "club_notifications",
        "club_settings",
        "club_logs",
        "club_fund_periods",
        "club_fund_transactions",
        "club_timelines"
    ];

    // Đăng ký callback cập nhật giao diện thời gian thực cho từng module
    const _uiRefreshRegistry = {};

    // Ghi nhận mốc thời gian ghi dữ liệu cục bộ để tránh re-render trùng lặp từ onSnapshot
    const _localWriteTimestamps = {};

    // Kích hoạt render lại giao diện khi có thay đổi từ Cloud Firestore
    function triggerPageRefresh(key, data) {
        const path = window.location.pathname;
        try {
            if (key === "club_members" && path.includes("members.html") && typeof loadMembersData === "function") {
                loadMembersData();
            } else if (key === "club_events" && path.includes("events.html") && typeof renderEventsGrid === "function") {
                renderEventsGrid();
            } else if (key === "club_tasks" && path.includes("tasks.html") && typeof renderTasksList === "function") {
                renderTasksList();
            } else if (key === "club_users" && path.includes("accounts.html") && typeof renderAccountsList === "function") {
                renderAccountsList();
            } else if (key === "club_timelines" && path.includes("timeline.html") && typeof renderTimeline === "function") {
                renderTimeline();
            } else if ((key === "club_members" || key === "club_tasks") && path.includes("dashboard.html") && typeof renderMetrics === "function") {
                renderMetrics();
                if (typeof renderUrgentTasks === "function") renderUrgentTasks();
                if (typeof renderDashboardLeaderboard === "function") renderDashboardLeaderboard();
            } else if (key === "club_notifications" && path.includes("notifications.html") && typeof renderNotificationsList === "function") {
                renderNotificationsList();
            } else if ((key === "club_fund_periods" || key === "club_fund_transactions") && path.includes("funds.html") && typeof renderFundMetrics === "function") {
                renderFundMetrics();
                if (typeof renderLedgerTable === "function") renderLedgerTable();
            }
        } catch (e) {
            console.warn("Lỗi cập nhật giao diện tự động:", e);
        }
    }

    // Thiết lập đồng bộ thời gian thực với Cloud Firestore
    function setupCloudSync() {
        if (typeof firebase === "undefined" || !firebase.apps || !firebase.apps.length) {
            console.info("ℹ️ Chạy ở chế độ lưu trữ cục bộ (Chưa phát hiện Firebase SDK).");
            return;
        }

        try {
            const db = firebase.firestore();

            MANAGED_KEYS.forEach(key => {
                const docRef = db.collection("app_data").doc(key);

                // Lắng nghe dữ liệu thay đổi trên Cloud theo thời gian thực
                docRef.onSnapshot((doc) => {
                    // Bỏ qua sự kiện nếu do chính máy này vừa ghi trong vòng 3.5 giây
                    const lastWrite = _localWriteTimestamps[key] || 0;
                    if (Date.now() - lastWrite < 3500) {
                        return;
                    }

                    if (doc.exists) {
                        const val = doc.data();
                        if (val && typeof val.data !== "undefined") {
                            const cloudData = val.data;

                            // Cập nhật vào bộ nhớ đệm LocalStorage
                            try {
                                localStorage.setItem(key, JSON.stringify(cloudData));
                            } catch (err) {
                                console.warn("Lỗi lưu cache LocalStorage:", err);
                            }

                            // Kích hoạt các callback UI đã đăng ký
                            if (_uiRefreshRegistry[key]) {
                                _uiRefreshRegistry[key].forEach(fn => {
                                    try { fn(cloudData); } catch (e) { console.error("Lỗi callback UI refresh:", e); }
                                });
                            }

                            // Kích hoạt cập nhật giao diện theo trang
                            triggerPageRefresh(key, cloudData);
                        }
                    } else {
                        // Nếu tài liệu chưa có trên Firestore nhưng có dữ liệu cục bộ, đồng bộ lên Cloud
                        const localItem = localStorage.getItem(key);
                        if (localItem) {
                            try {
                                const parsed = JSON.parse(localItem);
                                docRef.set({
                                    data: parsed,
                                    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                                }).catch(() => {});
                            } catch (e) {}
                        }
                    }
                }, err => {
                    console.warn(`Thông báo Firestore cho [${key}]:`, err.message);
                });
            });
        } catch (e) {
            console.warn("Lỗi khởi tạo đồng bộ Cloud Firestore:", e);
        }
    }

    // Khởi chạy đồng bộ khi DOM sẵn sàng
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", setupCloudSync);
    } else {
        setupCloudSync();
    }

    // Cung cấp đối tượng ClubStorage toàn cục tương thích hoàn toàn với tất cả mã nguồn hiện tại
    window.ClubStorage = {
        /**
         * Lấy dữ liệu theo khóa từ bộ nhớ đệm (đã đồng bộ với Cloud Firestore)
         * @param {string} key
         * @returns {any}
         */
        getData: function(key) {
            try {
                const raw = localStorage.getItem(key);
                if (raw === null || raw === undefined) {
                    return (key === "club_settings") ? {} : [];
                }
                return JSON.parse(raw);
            } catch (e) {
                console.error("ClubStorage.getData lỗi cho " + key + ":", e);
                return (key === "club_settings") ? {} : [];
            }
        },

        /**
         * Lưu dữ liệu: Ghi ngay lập tức vào LocalStorage và đồng bộ bất đồng bộ lên Cloud Firestore
         * @param {string} key
         * @param {any} data
         * @returns {Promise}
         */
        saveData: function(key, data) {
            // 1. Ghi ngay vào LocalStorage cache
            try {
                localStorage.setItem(key, JSON.stringify(data));
            } catch (e) {
                console.error("ClubStorage.saveData lỗi ghi LocalStorage:", e);
            }

            // 2. Ghi nhận mốc thời gian ghi cục bộ
            _localWriteTimestamps[key] = Date.now();

            // 3. Đồng bộ lên Cloud Firestore
            if (typeof firebase !== "undefined" && firebase.apps && firebase.apps.length) {
                try {
                    const db = firebase.firestore();
                    return db.collection("app_data").doc(key).set({
                        data: data,
                        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
                    }).catch(err => {
                        console.warn("Cảnh báo lưu Firestore bất đồng bộ cho [" + key + "]:", err.message);
                    });
                } catch (e) {
                    console.warn("Bỏ qua đồng bộ Firestore:", e.message);
                    return Promise.resolve();
                }
            }

            return Promise.resolve();
        },

        /**
         * Đăng ký callback khi dữ liệu thay đổi từ Cloud
         * @param {string} key
         * @param {Function} fn
         */
        registerUIRefresh: function(key, fn) {
            if (!_uiRefreshRegistry[key]) _uiRefreshRegistry[key] = [];
            _uiRefreshRegistry[key].push(fn);
        },

        /**
         * Tải trực tiếp tài liệu từ Firestore (hữu ích khi khởi động lần đầu hoặc cache rỗng)
         * @param {string} key
         * @returns {Promise<any>}
         */
        fetchCloudData: async function(key) {
            if (typeof firebase !== "undefined" && firebase.apps && firebase.apps.length) {
                try {
                    const doc = await firebase.firestore().collection("app_data").doc(key).get();
                    if (doc.exists && doc.data() && typeof doc.data().data !== "undefined") {
                        const data = doc.data().data;
                        localStorage.setItem(key, JSON.stringify(data));
                        return data;
                    }
                } catch (e) {
                    console.warn("Lỗi fetchCloudData cho [" + key + "]:", e);
                }
            }
            return this.getData(key);
        },

        /**
         * Xóa bộ nhớ đệm và tải lại trang
         */
        reset: function() {
            localStorage.clear();
            location.reload();
        }
    };
})();
