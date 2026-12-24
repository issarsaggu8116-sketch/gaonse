import mongoose from "mongoose";
import { User } from "../models/User.js";

// 👥 GET ALL USERS OF ADMIN'S CITY WITH OPTIONAL WALLET BALANCE SORT & ZONE FILTER
export const getCityUsers = async (req, res) => {
  try {
    const adminCityId = req.user.city;

    if (!adminCityId) {
      return res.status(400).json({ success: false, message: "City not set for this admin" });
    }

    const { sortBy, zoneId } = req.query;

    const aggregationPipeline = [
      {
        $match: {
          city: new mongoose.Types.ObjectId(adminCityId),
        },
      },
      {
        $lookup: {
          from: "wallets",
          localField: "_id",
          foreignField: "user",
          as: "walletInfo",
        },
      },
      {
        $lookup: {
          from: "orders",
          let: { userId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$user", "$$userId"] },
                "address.zone": { $ne: null },
              },
            },
            { $sort: { createdAt: -1 } },
            { $project: { zone: "$address.zone" } },
          ],
          as: "orderZones",
        },
      },
      {
        $lookup: {
          from: "subscriptions",
          let: { userId: "$_id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$user", "$$userId"] },
                "address.zone": { $ne: null },
              },
            },
            { $sort: { createdAt: -1 } },
            { $project: { zone: "$address.zone" } },
          ],
          as: "subZones",
        },
      },
      {
        $addFields: {
          walletBalance: {
            $ifNull: [{ $arrayElemAt: ["$walletInfo.balance", 0] }, 0],
          },
          rawZones: {
            $concatArrays: ["$orderZones.zone", "$subZones.zone"],
          },
        },
      },
      {
        $addFields: {
          zones: {
            $reduce: {
              input: "$rawZones",
              initialValue: [],
              in: {
                $let: {
                  vars: {
                    zId: {
                      $toString: {
                        $ifNull: ["$$this._id", "$$this"],
                      },
                    },
                    zName: { $ifNull: ["$$this.name", null] },
                  },
                  in: {
                    $cond: [
                      {
                        $or: [
                          { $eq: ["$$zId", ""] },
                          { $in: ["$$zId", "$$value._id"] },
                        ],
                      },
                      "$$value",
                      {
                        $concatArrays: [
                          "$$value",
                          [{ _id: "$$zId", name: "$$zName" }],
                        ],
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      },
      {
        $addFields: {
          zoneIds: {
            $map: {
              input: "$zones",
              as: "z",
              in: "$$z._id",
            },
          },
          primaryZoneName: {
            $let: {
              vars: { firstZone: { $arrayElemAt: ["$zones", 0] } },
              in: "$$firstZone.name",
            },
          },
        },
      },
    ];

    if (zoneId && zoneId !== "all") {
      aggregationPipeline.push({
        $match: {
          $or: [
            { zoneIds: zoneId.toString() },
            ...(mongoose.Types.ObjectId.isValid(zoneId)
              ? [{ zone: new mongoose.Types.ObjectId(zoneId) }]
              : []),
          ],
        },
      });
    }

    aggregationPipeline.push({
      $project: {
        name: 1,
        email: 1,
        phone: 1,
        walletBalance: 1,
        zones: 1,
        zoneIds: 1,
        primaryZoneName: 1,
      },
    });

    if (sortBy === "balance_asc") {
      aggregationPipeline.push({ $sort: { walletBalance: 1, name: 1 } });
    } else if (sortBy === "balance_desc") {
      aggregationPipeline.push({ $sort: { walletBalance: -1, name: 1 } });
    } else {
      // Default: sort by name
      aggregationPipeline.push({ $sort: { name: 1 } });
    }

    const users = await User.aggregate(aggregationPipeline);

    res.status(200).json({
      success: true,
      users,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

