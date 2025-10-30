import * as paymentProvider from 'interfaces-psp-v1-payment-service-provider';

export function getConfig() {
    return {
        title: 'Stripe(Google Pay, Apple Pay, Klarna etc)',
        paymentMethods: [{
            hostedPage: {
                title: 'Stripe(Google Pay, Apple Pay, Klarna etc)',
                billingAddressMandatoryFields: [],
                // logos: {
                //     white: {
                //         svg: 'https://example.com/logo-white.svg',
                //         png: 'https://example.com/logo-white.png',
                //     },
                //     colored: {
                //         svg: 'https://example.com/logo-colored.svg',
                //         png: 'https://example.com/logo-colored.png',
                //     },
                // },
            },
        }],
        credentialsFields: [{
            simpleField: {
                name: 'stripeApiKey',
                label: 'Secret API Key',
            },
        }],
    };
}