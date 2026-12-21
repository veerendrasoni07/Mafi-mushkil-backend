"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SupportController = exports.FAQ_ITEMS = void 0;
const env_1 = require("../../config/env");
const response_1 = require("../../shared/utils/response");
exports.FAQ_ITEMS = [
    {
        id: 'faq_1',
        question: 'How do I book a service?',
        answer: 'Open Home, tap a service, choose a category and product, then tap Book.',
        defaultExpanded: true,
    },
    {
        id: 'faq_2',
        question: 'How do I track my engineer?',
        answer: 'Go to Orders tab or Customer Dashboard to see your assigned engineer name and live status.',
        defaultExpanded: false,
    },
    {
        id: 'faq_3',
        question: 'How do I raise a complaint?',
        answer: 'Open the hamburger menu, tap Complain, pick your order, describe what went wrong, and submit.',
        defaultExpanded: false,
    },
    {
        id: 'faq_4',
        question: 'Can I cancel a request?',
        answer: 'Cancellation is handled by our support team before an engineer is dispatched. Contact support from the Support screen.',
        defaultExpanded: false,
    },
];
class SupportController {
    static getSupportInfo(_req, res) {
        (0, response_1.sendSuccess)(res, env_1.config.support);
    }
    static getFaqs(_req, res) {
        (0, response_1.sendSuccess)(res, exports.FAQ_ITEMS);
    }
}
exports.SupportController = SupportController;
