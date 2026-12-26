const [r, m] = await Promise.all([__lab.report(3000), meter(3000)]);
return { ...r, worklets: r.worklets.map((w) => w.address.slice(0, 90) + " " + w.state), meters: Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { different: v.different, first: v.some[0].split("|")[0] }])) };
