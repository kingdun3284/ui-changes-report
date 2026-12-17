export default {
    report: {
        title: 'Order management',
        summary: 'Grouping secondary actions keeps New order visible on narrow screens.',
        screens: [
            {
                id: 'orders',
                // viewports: ['desktop'], // Override the project default for this screen only.
                title: 'Orders',
                states: [
                    {
                        id: 'closed',
                        title: 'Menu closed',
                        changes: [{ target: 'button', description: 'More actions appears beside New order.' }],
                    },
                    {
                        id: 'open',
                        title: 'Menu open',
                        before: false,
                        changes: [{ target: 'menu', description: 'The menu opens below the button.' }],
                    },
                ],
            },
        ],
    },
    capture: {
        orders: {
            app: 'web',
            async run({ page, side, capture }) {
                await page.goto('/orders')
                await page.getByRole('heading', { name: 'Orders' }).waitFor()
                const button = page.getByRole('button', { name: 'More actions' })
                await capture('closed', { button })
                if (side === 'before') return
                await button.click()
                const menu = page.getByRole('menu')
                await menu.waitFor()
                await capture('open', { menu })
            },
        },
    },
}
